"""Pruebas con cuentas desechables. Ningún mensaje ni clave se envía a terceros."""
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from engines import mapbox_live
from server import identity
from server.main import create_app


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    path = tmp_path_factory.mktemp('v2') / 'test.sqlite'
    with TestClient(create_app(db_path=path)) as session:
        yield session


def test_link_and_pair(client,monkeypatch):
    email='test-v2@example.com'
    old=client.post('/auth/register',json=dict(email=email,password=str(uuid4()))).json()
    assert client.get('/auth/admin/summary').status_code==403
    monkeypatch.setenv('VESMOVE_AUTH_URL','https://example.supabase.co')
    monkeypatch.setenv('VESMOVE_AUTH_PUBLIC_KEY','sb_publishable_test')
    uid=str(uuid4())
    proof={'token':uuid4().hex}
    user=dict(email=email,id=uid,user_metadata={'role':'admin'})
    def send(method,url,**kw):
        assert url.endswith('/auth/v1/user') and kw['headers']['Authorization']=='Bearer '+proof['token']
        return httpx.Response(200,request=httpx.Request(method,url),json=user)
    monkeypatch.setattr(identity.httpx,'request',send)
    assert client.post('/auth/exchange',json=proof).status_code==403
    user['email_confirmed_at']='2026-01-01'
    new=client.post('/auth/exchange',json=proof).json()
    assert old['id']==new['id'] and new['role']=='user'
    user['id']=str(uuid4())
    assert client.post('/auth/exchange',json=proof).status_code==409
    code=client.post('/auth/mobile-code',json={}).json()
    h={'X-VesMove-Client':'android'}
    assert client.post('/auth/mobile',json=code).status_code==403
    result=client.post('/auth/mobile',headers=h,json=code).json()
    assert client.post('/auth/mobile',headers=h,json=code).status_code==401
    assert result['id']==old['id']
    auth={'Authorization':'Bearer '+result['token']}
    client.get('/history?kind=simulated',headers=auth).raise_for_status()
    client.post('/auth/logout-all',json={}).raise_for_status()
    assert client.get('/history?kind=simulated',headers=auth).status_code==401


def test_profiles_and_places(client):
    client.post('/auth/register',json={'email':'map@example.com','password':str(uuid4())}).raise_for_status()
    catalog=client.get('/mapa/catalogo').json()
    assert len(catalog['distritos'])>=43
    assert client.get('/places?q=pastor').json()
    def speeds(day,h,m):
        features=client.get(f'/traffic-map?dia={day}&hora={h}&minuto={m}').json()['features']
        return {v['id']:v['velocidad_kmh'] for f in features
                if (v:=f['properties']).get('grupo')=='pastor'}
    am=speeds('laboral',8,0)
    assert am and am!=speeds('domingo',8,0) and am!=speeds('laboral',8,30)


def test_mapbox_coverage_and_fallback(client,monkeypatch):
    monkeypatch.setenv('VESMOVE_MAPBOX_TOKEN','test')
    route={'legs':[{'annotation':{'congestion_numeric':[50,None],'distance':[300,700],'duration':[60,140]}}],
           'geometry':{'type':'LineString','coordinates':[[-76.95,-12.21],[-76.947,-12.213],[-76.94,-12.22]]},
           'duration':200,'duration_typical':120,'distance':1000}
    result={'routes':[route,dict(route,duration=174)]}
    def get(url,**kwargs):
        assert 'driving-traffic' in url and kwargs['params']['access_token']=='test'
        return httpx.Response(200,request=httpx.Request('GET',url),json=result)
    monkeypatch.setattr(mapbox_live.httpx,'get',get)
    monkeypatch.setattr(client.app.state.routing,'optimize',lambda *a:{'fuente_trafico':'simulado'})
    body={'origen':dict(lon=-76.95,lat=-12.21),'destino':dict(lon=-76.94,lat=-12.22)}
    def fetch(**extra):
        return client.post('/routes/optimize',json=dict(body,**extra)).json()
    data=fetch()
    assert data['fuente_trafico']=='mapbox'
    best=data['rutas'][0]
    assert best['tiempo_estimado_s']==174 and best['cobertura_trafico_pct']==30
    assert fetch(dia='laboral',hora=9)['fuente_trafico']=='simulado'
    route['legs'][0]['annotation']['congestion_numeric']=[None,None]
    assert fetch()['fuente_trafico']=='simulado'


def test_hybrid_reranks_and_keeps_zero(client, monkeypatch):
    from server import route_api
    from engines.route_traffic import NavigationProfiles

    def mock_route(duration, values):
        return dict(distance=300,duration=duration,duration_typical=42,
                    geometry=dict(type='LineString',coordinates=[
                        [-76.94,-12.21],[-76.94,-12.211],[-76.94,-12.212],[-76.94,-12.213]]),
                    legs=[dict(annotation=dict(distance=[100,100,100],duration=[15,15,15],
                                               congestion_numeric=values))])

    # Deterministic match for the synthetic geometry. Only the middle road has a profile.
    engine = client.app.state.profiles
    eid = next(k for k,g in engine.edges.items() if g == 'pastor')
    def match(a,b):
        assert a[1] != -12.21    # 0 is a known level and must bypass the matcher
        return eid if a[1] == -12.211 else None
    monkeypatch.setattr(engine.index,'match',match)
    monkeypatch.setenv('VESMOVE_MAPBOX_TOKEN','test')
    routes = [mock_route(45, [0,None,None]),mock_route(65,[0,60,88])]
    def get(url,**kw):
        assert 'duration' in kw['params']['annotations']
        return httpx.Response(200,request=httpx.Request('GET',url),json={'routes':routes})
    monkeypatch.setattr(mapbox_live.httpx,'get',get)
    body = dict(origen=dict(lon=-76.94,lat=-12.21),destino=dict(lon=-76.94,lat=-12.213))
    def request(h):
        monkeypatch.setattr(route_api,'lima',lambda:('laboral',h,0))
        return client.post('/routes/optimize',json=body).json()
    peak = request(8)
    live, hybrid = peak['rutas']
    assert live['tiempo_estimado_s'] == 65 and live['cobertura_mapbox_pct'] == 100
    assert live['ajuste_horario_s'] == 0
    assert hybrid['fuente_trafico']=='mixto'
    assert [s['fuente'] for s in hybrid['tramos_trafico']] == ['mapbox','horario','sin_datos']
    speed = NavigationProfiles(engine, 'laboral', 8, 0).get(eid)
    assert hybrid['tiempo_estimado_s'] == pytest.approx(45 + 360/speed - 15, abs=.001)
    assert hybrid['cobertura_mapbox_pct'] == 33.3
    assert hybrid['sin_datos_pct'] == 33.3
    off = request(2)
    assert off['modo'] == 'trafico_mixto' and off['recomendada']==0
    assert off['rutas'][0]['tiempo_estimado_s'] == 45
    assert off['rutas'][0]['tramos_trafico'][0]['estado']=='fluido'
    assert client.get('/health').json()['trafico_mixto'] is True


def test_multi_leg_missing_data_and_invalid_geometry(client):
    from engines.route_traffic import NavigationProfiles
    engine = client.app.state.profiles
    profiles = NavigationProfiles(engine, 'domingo', 9, 30)
    route = dict(distance=300, duration=20,
                 geometry=dict(type='LineString',coordinates=[[0,0],[.001,0],[.002,0],[.003,0]]),
                 legs=[dict(annotation=dict(distance=[100,100],duration=[5,5],congestion_numeric=[0,0])),
                       dict(annotation=dict(distance=[100],duration=[10],congestion_numeric=[None]))])
    option = mapbox_live.candidate(route, profiles)
    assert option['tiempo_estimado_s'] == 20 and option['sin_datos_pct']==33.3
    assert [(b['desde'],b['hasta']) for b in option['tramos_trafico']] == [(0,2),(2,3)]
    route['legs'][0]['annotation']['duration'].pop()
    with pytest.raises(ValueError):
        mapbox_live.candidate(route, profiles)


def test_estimates_extend_to_local_roads_only_for_navigation(client):
    from engines.route_traffic import NavigationProfiles
    from server.route_api import speeds

    engine=client.app.state.profiles
    profiles=NavigationProfiles(engine,'laboral',8,30)
    corridor=speeds(client.app,'laboral',8,30)
    assert all(profiles.get(k)==value for k,value in corridor.items())
    assert profiles.match([-77,-11],[-77.0001,-11]) is None
    # A road outside Pastor Sevilla can be estimated even without OSRM node IDs.
    eid, line = next((k,g['coordinates']) for k,g in engine.geometry.items()
                     if k not in corridor and engine.traffic.edges[k].get('nombre')=='Avenida Central'
                     and 30 < engine.traffic.edges[k]['longitud_m'] < 130
                     and len(g['coordinates'])==2 and profiles.match(*g['coordinates'])==k)
    assert profiles.match(*line[::-1]) != eid
    raw=dict(geometry=dict(type='LineString', coordinates=line), duration=2, distance=50,
             legs=[dict(annotation=dict(distance=[50],duration=[2],nodes=[0,1]))])
    simulated=client.app.state.routing.evaluate(raw,0,{},corridor)
    assert simulated['tiempo_estimado_s']==2 and 'tramos_trafico' not in simulated
    nav=client.app.state.routing.evaluate(raw,0,{},profiles)
    assert nav['cobertura_horaria_pct']==100 and nav['tiempo_estimado_s']>2
    assert nav['tramos_trafico'][0]['fuente']=='horario' and nav['cobertura_mapbox_pct']==0


def test_failed_provider_uses_estimated_route(client,monkeypatch):
    monkeypatch.setenv('VESMOVE_MAPBOX_TOKEN','test')
    def fail(*args,**kwargs):
        raise httpx.ReadTimeout('test')
    monkeypatch.setattr(mapbox_live.httpx,'get',fail)
    monkeypatch.setattr(client.app.state.routing,'optimize',lambda *a:{'fuente_trafico':'simulado'})
    body = dict(origen=dict(lon=-76.94,lat=-12.21),destino=dict(lon=-76.94,lat=-12.213))
    assert client.post('/routes/optimize',json=body).json()['fuente_trafico']=='simulado'

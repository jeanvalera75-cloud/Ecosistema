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
    route={'legs':[{'annotation':{'congestion_numeric':[50,None],'distance':[300,700]}}],
           'geometry':{'type':'LineString','coordinates':[[-76.95,-12.21],[-76.94,-12.22]]},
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

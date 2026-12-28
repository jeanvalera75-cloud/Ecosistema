"""Public districts, out-of-district navigation and login with a local Supabase double."""
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from shapely.geometry import Point, shape

from engines import mapbox_live
from server import accounts, identity
from server.main import create_app


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    with TestClient(create_app(db_path=tmp_path_factory.mktemp('v22')/'private.sqlite')) as c:
        yield c


@pytest.fixture
def provider(client, monkeypatch):
    client.cookies.clear()
    monkeypatch.setenv('VESMOVE_AUTH_URL','https://test.supabase.co')
    monkeypatch.setenv('VESMOVE_AUTH_PUBLIC_KEY','sb_publishable_test')
    calls = []
    user = dict(id=str(uuid4()),email='correo@example.com',email_confirmed_at=None)
    faults = {}
    def stub(method,url,**opts):
        path=url.split('/auth/v1/')[1].split('?')[0]
        calls.append(path)
        status=200
        if path in faults:
            status, data=faults[path]
        elif path=='user':
            assert opts['headers']['Authorization'].startswith('Bearer ')
            data=user
        elif path=='token':
            if user['email_confirmed_at']:
                data={'user':user,'access_token':uuid4().hex}
            else:
                status,data=400,{'error_code':'email_not_confirmed'}
        else:
            assert path in ('signup','resend')
            assert url.endswith('redirect_to='+identity.PUBLIC+'/')
            if path=='resend':
                assert opts['json']==dict(type='signup',email=user['email'])
            data={}
        return httpx.Response(status,request=httpx.Request(method,url),json=data)
    monkeypatch.setattr(identity.httpx,'request',stub)
    return calls,user,faults


def test_confirm_before_first_session(client,provider):
    calls,user,_=provider
    creds=dict(email=user['email'],password=uuid4().hex)
    pair={'X-VesMove-Client':'android'}
    reg=client.post('/auth/register',json=creds)
    assert reg.status_code==201 and reg.json()['pending'] and 'token' not in reg.json()
    login=client.post('/auth/login',json=creds,headers=pair)
    assert login.status_code==403 and login.json()['pending'] and 'token' not in login.json()
    assert client.post('/auth/resend',json={'email':creds['email']}).json()['retry_after']>0
    assert calls==['signup','token']
    assert client.get('/auth/session').status_code==401
    with accounts.database(client.app.state.db) as db:
        db.execute('DELETE FROM auth_attempts WHERE address LIKE ?',('mail:%',))
    assert client.post('/auth/login',json=creds).status_code==403
    assert calls[-2:]==['token','resend']
    proof=dict(token=uuid4().hex)
    assert client.post('/auth/confirm',json=proof).status_code==403
    user['email_confirmed_at']='2026-12-27'
    assert client.post('/auth/confirm',json=proof).json()=={'confirmed':True}
    assert client.get('/auth/session').status_code==401
    token=client.post('/auth/login',json=creds,headers=pair).json()['token']
    android=client.get('/auth/session',headers={'Authorization':'Bearer '+token}).json()
    assert client.post('/auth/login',json=creds).json()['id']==android['id']
    assert calls.count('resend')==1


def test_google_identity_and_no_repeat_mail(client,provider):
    calls,user,_=provider
    user.update(email='google@example.com',email_confirmed_at='2026-12-27',
                app_metadata=dict(provider='google'),user_metadata=dict(email_verified=True))
    proof=dict(token=uuid4().hex,google=True)
    assert client.post('/auth/exchange',json=proof).status_code==403
    identity_data=dict(email=user['email'],email_verified=False)
    user['identities']=[dict(provider='google',identity_data=identity_data)]
    assert client.post('/auth/exchange',json=proof).status_code==403
    identity_data.update(email_verified=True,email='other@example.com')
    assert client.post('/auth/exchange',json=proof).status_code==403
    identity_data['email']=user['email']
    assert client.post('/auth/exchange',json=proof).json()['email']==user['email']
    assert calls==['user']*4


def test_bad_login_and_provider_limits(client,provider):
    calls,user,faults=provider
    user['email']='limits@example.com'
    credentials=dict(email=user['email'],password=uuid4().hex)
    faults['token']=(400,{'error_code':'invalid_credentials'})
    assert client.post('/auth/login',json=credentials).status_code==401
    assert calls==['token']
    faults.clear()
    faults['resend']=(429,{})
    response=client.post('/auth/login',json=credentials)
    assert response.status_code==429 and 'pending' not in response.json()
    assert client.get('/auth/session').status_code==401


def test_district_centers_and_aliases(client):
    rows=client.get('/mapa/catalogo').json()['distritos']
    assert len(rows)==43
    for d in rows:
        geo=client.get('/mapa/distritos/'+d['codigo']).json()['limite']['geometry']
        assert shape(geo).covers(Point(d['lon'],d['lat']))
        for name in [d['nombre'],*d['alias']]:
            result=client.get('/places',params={'q':name}).json()[0]
            assert result['codigo']==d['codigo'] and result['tipo']=='distrito'
    assert not any(r['tipo']=='distrito' for r in client.get('/places?q=Av.%20Lima').json())


def test_legacy_password_cannot_skip_confirmation(client,provider,monkeypatch):
    calls,user,faults=provider
    user['email']='legacy-lima@example.com'
    creds={'email':user['email'],'password':uuid4().hex}
    with monkeypatch.context() as local:
        local.delenv('VESMOVE_AUTH_URL')
        local.delenv('VESMOVE_AUTH_PUBLIC_KEY')
        previous=client.post('/auth/register',json=creds).json()
        pair=client.post('/auth/mobile-code',json={}).json()
    assert client.get('/auth/session').status_code==401
    assert client.post('/auth/mobile',headers={'X-VesMove-Client':'android'},json=pair).status_code==403
    faults['token']=(400,{'error_code':'invalid_credentials'})
    assert client.post('/auth/login',json=creds).status_code==403
    assert calls==['token','signup']
    faults.clear()
    user['email_confirmed_at']='2026-12-27'
    assert client.post('/auth/login',json=creds).json()['id']==previous['id']


def test_route_across_lima(client,monkeypatch):
    def point(q):
        r=client.get('/places',params={'q':q}).json()[0]
        return {k:r[k] for k in ('lat','lon')}
    origin,destination=point('Comas'),point('Miraflores')
    coords=[[loc['lon'],loc['lat']] for loc in (origin,destination)]
    def mock(url,**kw):
        assert all(f"{lon:.6f},{lat:.6f}" in url for lon,lat in coords)
        route=dict(distance=25000,duration=3200,geometry=dict(type='LineString',coordinates=coords),
                   legs=[dict(annotation=dict(distance=[25000],duration=[3200],congestion_numeric=[48]))])
        return httpx.Response(200,request=httpx.Request('GET',url),json={'routes':[route]})
    monkeypatch.setenv('VESMOVE_MAPBOX_TOKEN','test')
    monkeypatch.setattr(mapbox_live.httpx,'get',mock)
    r=client.post('/routes/optimize',json=dict(origen=origin,destino=destination)).json()['rutas'][0]
    assert r['geometria']['coordinates']==coords and r['cobertura_mapbox_pct']==100

"""Integration tests with an isolated on-disk database. No OSRM network needed."""
import sqlite3
from contextlib import closing
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from server.main import create_app


def credentials(email="ana@example.com"):
    return dict(email=email, password="prueba-de-integracion")


def trip(kind="real", source="web"):
    return dict(kind=kind, client_id=str(uuid4()), source=source, completed_at=1799000000,
                origin=dict(name="Pastor Sevilla · norte", lat=-12.208437, lon=-76.9517118),
                destination=dict(name="Pastor Sevilla · sur", lat=-12.2310867, lon=-76.9381724),
                distance_m=2926.8, duration_s=245.2)


@pytest.fixture(scope="module")
def db_path(tmp_path_factory):
    return tmp_path_factory.mktemp("vesmove") / "test.sqlite3"


@pytest.fixture(scope="module")
def server(db_path):
    with TestClient(create_app(db_path=db_path)) as client:
        yield client


def android(client, url="/auth/login", email="ana@example.com"):
    result = client.post(url, json=credentials(email), headers={"X-VesMove-Client":"android"})
    assert result.status_code in (200,201)
    return {"Authorization": "Bearer " + result.json()["token"]}


def test_simulator_requires_auth(server):
    for path in ("/simulation/status", "/traffic-map", "/history?kind=real"):
        assert server.get(path).status_code == 401
    for path in ("/simulation/trip", "/simulation/select", "/history", "/traffic/demo"):
        assert server.post(path, json={}).status_code == 401
    assert server.post("/auth/login", json=credentials(), headers={"sec-fetch-site":"cross-site"}).status_code == 403


def test_sessions_and_history(server, db_path):
    result = server.post("/auth/register", json=credentials("ANA@Example.com"))
    assert result.status_code == 201
    assert "httponly" in result.headers["set-cookie"].lower()
    assert "token" not in result.json()
    assert result.json()["email"] == "ana@example.com"
    assert server.post("/auth/register", json=credentials()).status_code == 409
    assert server.post("/auth/login", json=dict(credentials(),password="incorrecta")).status_code == 401
    bad = server.post("/auth/register", json=dict(credentials(),password="short"))
    assert bad.status_code == 422 and "short" not in bad.text
    phone = android(server)
    other = android(server, "/auth/register", "eva@example.com")
    normal = trip()
    simulated = trip("simulated", "android")
    first = server.post("/history", json=normal).json()
    assert "id" in first
    assert server.post("/history", headers=phone, json=normal).json() == first
    assert server.post("/history", json=dict(normal,distance_m=1)).status_code == 409
    assert server.post("/history", headers=phone, json=simulated).status_code == 200
    assert server.post("/history", json=dict(trip(),user_id=result.json()["id"])).status_code == 422
    assert server.post("/history", json=dict(trip(),distance_m=-1)).status_code == 422
    assert server.get("/history?kind=real",headers=phone).json()["items"] == [{**normal,**first}]
    panel = server.get("/history?kind=simulated")
    assert panel.headers["cache-control"] == "no-store"
    assert [row["client_id"] for row in panel.json()["items"]] == [simulated["client_id"]]
    for kind in ("real","simulated"):
        assert server.get(f"/history?kind={kind}",headers=other).json()["items"] == []
    path = "/history/" + str(first["id"])
    assert server.request("DELETE",path,headers=other,json={}).status_code == 404
    assert server.get("/history?kind=real", headers={"X-VesMove-Account":"wrong"}).status_code == 401
    assert server.request("DELETE",path,headers=phone,json={}).status_code == 200
    assert server.get("/history?kind=real").json()["items"] == []
    with closing(sqlite3.connect(db_path)) as conn:
        hashes = conn.execute("SELECT password_hash FROM accounts").fetchall()
        assert all(value.startswith("$argon2id$") for (value,) in hashes)
        assert phone["Authorization"].split()[1] not in str(conn.execute("SELECT digest FROM sessions").fetchall())
    assert server.post("/auth/logout", json={}).status_code == 200
    assert server.get("/auth/session").status_code == 401
    assert server.get("/auth/session", headers=phone).status_code == 200


def test_cursor(server):
    account = android(server, "/auth/register","cursor@example.com")
    ids = [server.post("/history",json=trip(),headers=account).json()["id"] for _ in range(3)]
    page = server.get("/history?kind=real&limit=2",headers=account).json()
    assert [item["id"] for item in page["items"]] == ids[:0:-1]
    more = server.get(f"/history?kind=real&before={page['next']}",headers=account).json()
    assert more["next"] is None and more["items"][0]["id"] == ids[0]


def test_per_account_schedule(server, monkeypatch):
    a = android(server, "/auth/register", "first@example.com")
    b = android(server, "/auth/register", "second@example.com")
    assert server.post("/simulation/select",headers=a,json={"hora":8}).json()["activo"]
    assert not server.get("/simulation/status",headers=b).json()["activo"]
    record = trip()
    request = {"origen":record["origin"],"destino":record["destination"]}
    assert server.post("/simulation/trip",headers=b,json=request).status_code == 409
    assert server.post("/simulation/select",headers=b,json={"hora":13,"dia":"sabado"}).status_code == 200
    assert server.get("/simulation/status",headers=a).json()["hora"] == 8
    assert server.get("/simulation/status",headers=b).json()["hora"] == 13
    def offline(*args, **kwargs):
        raise TimeoutError()
    monkeypatch.setattr("server.vehicle_api.urlopen", offline)
    result = server.post("/simulation/trip",headers=a,json=request)
    assert result.status_code == 200
    route = result.json()["rutas"][0]
    assert route["fuente_ruta"] == "local"
    assert 2500 < route["distancia_m"] < 5000
    coords = route["geometria"]["coordinates"]
    lon, lat = coords[len(coords)//2]
    request["semaforos"] = [dict(lat=lat,lon=lon)]
    signal_route = server.post("/simulation/trip",headers=a,json=request).json()["rutas"][0]
    assert len(signal_route["eventos"]) == 1
    assert signal_route["tiempo_estimado_s"] >= route["tiempo_estimado_s"]
    request["destino"] = dict(lat=0,lon=0)
    assert server.post("/simulation/trip",headers=a,json=request).status_code == 502
    assert server.get("/history?kind=simulated",headers=a).json()["items"] == []


def test_persistence_and_expiration(tmp_path):
    path = tmp_path / "private.sqlite3"
    with TestClient(create_app(db_path=path)) as first:
        token = android(first, "/auth/register")
        first.post("/history",json=trip(),headers=token).raise_for_status()
    with TestClient(create_app(db_path=path)) as second:
        assert len(second.get("/history?kind=real",headers=token).json()["items"]) == 1
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("UPDATE sessions SET expires=1")
        assert second.get("/history?kind=real",headers=token).status_code == 401
        assert second.get("/simulation/status",headers=token).status_code == 401

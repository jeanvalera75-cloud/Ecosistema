"""Prueba opcional. Usar exclusivamente una base local desechable y vacía."""
import os
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from server.main import create_app

def test_postgres(tmp_path):
    url = os.environ.get("VESMOVE_TEST_PG")
    if not url:
        pytest.skip("Requiere VESMOVE_TEST_PG local")
    opts = psycopg.conninfo.conninfo_to_dict(url)
    assert opts.get("host") == "127.0.0.1" and "hostaddr" not in opts
    sql = (Path(__file__).parents[1] / "supabase/migrations/202612230001_vesmove.sql").read_text()
    with psycopg.connect(url, autocommit=True) as conn:
        assert conn.execute("SELECT to_regnamespace('vesmove')").fetchone()[0] is None
        conn.execute(sql)
        conn.execute(sql)
        assert conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname='vesmove' AND rowsecurity").fetchone()[0] == 5
    credentials = dict(email="test@example.com", password=str(uuid4()))
    with TestClient(create_app(db_path=tmp_path/"traffic.sqlite",postgres_url=url)) as c:
        assert c.get("/health").json()["cuentas"]=="postgresql"
        assert c.post("/auth/register",json=credentials).status_code==201
        assert c.post("/auth/register",json=credentials).status_code==409
        token=c.post("/auth/login",headers={"X-VesMove-Client":"android"},json=credentials).json()["token"]
        headers={"Authorization":"Bearer "+token}
        code=c.post("/auth/mobile-code",json={}).json()
        c.post("/auth/mobile",json=code,headers={"X-VesMove-Client":"android"}).raise_for_status()
        assert c.post("/auth/mobile",json=code,headers={"X-VesMove-Client":"android"}).status_code==401
        c.post("/simulation/select",json={"hora":8}).raise_for_status()
        assert c.get("/simulation/status",headers=headers).json()["hora"]==8
        c.get("/traffic-map",headers=headers).raise_for_status()
        trip=dict(kind="simulated",client_id=str(uuid4()),source="android",completed_at=1799000000,
                  origin=dict(name="inicio",lat=-12.208437,lon=-76.9517118),
                  destination=dict(name="fin",lat=-12.2310867,lon=-76.9381724),
                  distance_m=2926.8,duration_s=245.2)
        saved=c.post("/history",headers=headers,json=trip).json()
        assert "id" in saved and c.post("/history",json=trip).json()==saved
        assert len(c.get("/history?kind=simulated").json()["items"])==1
        c.post("/auth/register",json=dict(credentials,email="otro@example.com")).raise_for_status()
        assert not c.get("/history?kind=simulated").json()["items"]
        endpoint="/history/"+str(saved["id"])
        assert c.request("DELETE",endpoint,json={}).status_code==404
    with TestClient(create_app(db_path=tmp_path/"new.sqlite",postgres_url=url)) as c:
        assert len(c.get("/history?kind=simulated",headers=headers).json()["items"])==1
        c.request("DELETE",endpoint,json={},headers=headers).raise_for_status()
        from server.identity import reserve_mail
        from types import SimpleNamespace
        req = SimpleNamespace(app=c.app)
        assert reserve_mail(req,credentials["email"]) == 0
        assert 0 < reserve_mail(req,credentials["email"]) <= 60

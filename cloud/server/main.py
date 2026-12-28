"""Shared VesMove API. Live observations are conditional on route coverage."""
import json, os, sqlite3, time
from server import identity, catalog, accounts, history as trip_history
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.gzip import GZipMiddleware
from engines.routing_engine import RoutingEngine
from server.traffic_map import install_traffic_map
from server.route_api import install_routes
from server.simulation_api import install_simulation
from server.vehicle_api import install_vehicle
from engines.traffic_profile_engine import ProfileEngine

from pathlib import Path
from contextlib import asynccontextmanager, closing
from fastapi import FastAPI, HTTPException, Query, Depends
from engines.signal_engine import SignalEngine
from engines.traffic_engine import TrafficEngine
from pydantic import BaseModel, Field

class DemoSample(BaseModel):
    edge_id: str
    velocidad_kmh: float = Field(ge=0, le=150, allow_inf_nan=False)
ROOT=Path(__file__).resolve().parents[1]

def read(name):
    return json.loads((ROOT/'data'/name).read_text(encoding='utf-8'))

def create_app(root=ROOT, db_path=None, *, postgres_url=None):
    @asynccontextmanager
    async def lifespan(app):
        def load(name): return json.loads((root/'data'/name).read_text(encoding='utf-8'))
        graph=load('processed/grafo_vial.json')
        registry=load('processed/semaforos_registrados.json')
        app.state.edges={e['id']:e for e in graph['edges']}
        app.state.nodes=len(graph['nodes'])
        app.state.engine=SignalEngine(registry,load('config/ciclos_demo.json'))
        app.state.start=time.monotonic()
        db=Path(db_path or os.getenv('VESMOVE_DB_PATH') or root/'data'/'storage'/'vesmove.sqlite3')
        db.parent.mkdir(parents=True,exist_ok=True)
        url = postgres_url if postgres_url is not None else (
            os.getenv("VESMOVE_DATABASE_URL") if db_path is None else None
        )
        if url:
            app.state.db = accounts.Postgres(url)
            with accounts.database(app.state.db) as remote:
                for table in ("accounts", "sessions", "trips", "auth_attempts", "schedules"):
                    remote.execute(f"SELECT 1 FROM vesmove.{table} LIMIT 0")
        else:
            if db_path is None and os.getenv("VESMOVE_REQUIRE_POSTGRES") == "1":
                raise RuntimeError("Configura VESMOVE_DATABASE_URL en el servidor.")
            accounts.initialize(db)
            app.state.db = db
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute('CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
            conn.execute('INSERT OR REPLACE INTO metadata VALUES (?,?)',('schema_version','2'))
        app.state.traffic_db=db
        app.state.traffic=TrafficEngine(db,app.state.edges)
        app.state.profiles=ProfileEngine(root,app.state.traffic)
        app.state.routing=RoutingEngine(root,app.state.edges,app.state.traffic,app.state.engine,app.state.start)
        yield
    app=FastAPI(title='VesMove Traffic API',version='2.2.0',lifespan=lifespan)
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.include_router(accounts.router)
    app.include_router(identity.router)
    app.include_router(catalog.router)
    app.include_router(trip_history.router)

    @app.middleware("http")
    async def protect(request, call_next):
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            # No cross-origin forms, including login CSRF. No CORS grants.
            if request.headers.get("sec-fetch-site") == "cross-site":
                return JSONResponse({"detail": "Origen no permitido."}, status_code=403)
            if request.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return JSONResponse({"detail": "Se requiere JSON."}, status_code=415)
        response = await call_next(request)
        if request.url.path.startswith(("/auth/", "/history", "/simulation/", "/traffic-map", "/routes/", "/asistente/", "/places")):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if request.url.path in ("/","/index.html"):
            response.headers["Cache-Control"]="no-cache"
        response.headers["Permissions-Policy"]="geolocation=(self), microphone=(), camera=()"
        response.headers["X-Frame-Options"] = "DENY"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        # Never echo passwords or coordinates in validation errors.
        message = "Revisa el correo y la contraseña (8 a 128 caracteres)." if request.url.path.startswith("/auth/") else "Revisa los datos enviados."
        return JSONResponse({"detail": message}, status_code=422)

    @app.get('/health')
    def health():
        with accounts.database(app.state.db) as remote:
            remote.execute("SELECT 1 FROM accounts LIMIT 0")
        with closing(sqlite3.connect(app.state.traffic_db)) as conn:
            version=conn.execute("SELECT value FROM metadata WHERE key='schema_version'").fetchone()[0]
        configured = bool(os.getenv('VESMOVE_MAPBOX_TOKEN','').strip())
        return {'estado':'ok','version':'2.2','cuentas':'postgresql' if isinstance(app.state.db, accounts.Postgres) else 'sqlite','sqlite':True,'schema_version':version,'modo':'experimental','proveedor_trafico':'mapbox' if configured else 'perfiles','auth_externa':bool(os.getenv('VESMOVE_AUTH_URL') and os.getenv('VESMOVE_AUTH_PUBLIC_KEY')),'trafico_real':configured,'cobertura':'por_tramo','trafico_mixto':configured,'navegacion_propia':False}
    @app.get('/roads/summary')
    def summary():
        return {'nodos':app.state.nodes,'tramos':len(app.state.edges),'restricciones_aplicadas':False}
    @app.get('/roads')
    def roads(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=500)):
        edges=app.state.edges
        return {'total':len(edges),'offset':offset,'items':list(edges.values())[offset:offset+limit]}
    @app.get('/roads/{edge_id}')
    def road(edge_id:str):
        if edge_id not in app.state.edges: raise HTTPException(404,'Tramo no encontrado')
        return app.state.edges[edge_id]
    @app.get('/signals')
    def signals():
        return {'total':len(app.state.engine.registry),'items':list(app.state.engine.registry.values()),'modo':'experimental'}
    @app.get('/signals/{sid}')
    def signal(sid:str):
        engine=app.state.engine
        if sid not in engine.registry: raise HTTPException(404,'Semaforo no encontrado')
        return engine.registry[sid]
    @app.get('/signals/{sid}/state')
    def state(sid:str,entrada:str,salida:str):
        engine=app.state.engine
        if sid not in engine.registry: raise HTTPException(404,'Semaforo no encontrado')
        try: result=engine.state(sid,entrada,salida,time.monotonic()-app.state.start)
        except ValueError as exc: raise HTTPException(422,str(exc)) from exc
        return {'id':sid,'entrada':entrada,'salida':salida,**result,'modo':'experimental','autorizacion_circular':False}
    @app.post('/traffic/demo', dependencies=[Depends(accounts.current_account)])
    def demo(sample: DemoSample):
        if sample.edge_id not in app.state.edges: raise HTTPException(404,'Tramo no encontrado')
        app.state.traffic.record(sample.edge_id,sample.velocidad_kmh)
        return app.state.traffic.state(sample.edge_id)
    @app.get('/traffic/{edge_id}')
    def traffic(edge_id:str):
        if edge_id not in app.state.edges: raise HTTPException(404,'Tramo no encontrado')
        return app.state.traffic.state(edge_id)
    @app.get('/traffic/{edge_id}/history')
    def history(edge_id:str,limit:int=Query(100,ge=1,le=500)):
        if edge_id not in app.state.edges: raise HTTPException(404,'Tramo no encontrado')
        return {'items':app.state.traffic.history(edge_id,limit)}
    install_traffic_map(app)
    install_routes(app)
    install_simulation(app)
    install_vehicle(app)
    if (root / 'site' / 'index.html').is_file():
        app.mount("/", StaticFiles(directory=root / "site",html=True), name="react")
    elif (root / "web").is_dir():
        app.mount("/", StaticFiles(directory=root / "web", html=True), name="web")
    return app
app=create_app()


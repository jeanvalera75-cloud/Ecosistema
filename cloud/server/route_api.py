from fastapi import HTTPException
from pydantic import BaseModel, Field

class Point(BaseModel):
    lon: float = Field(ge=-180,le=180,allow_inf_nan=False)
    lat: float = Field(ge=-90,le=90,allow_inf_nan=False)
class RouteRequest(BaseModel):
    origen: Point
    destino: Point

def install_routes(app):
    @app.post('/routes/optimize')
    def optimize(body:RouteRequest):
        try:
            return app.state.routing.optimize((body.origen.lon,body.origen.lat),(body.destino.lon,body.destino.lat))
        except (OSError,ValueError,KeyError,IndexError,TypeError) as exc:
            raise HTTPException(502,'No se pudo calcular la ruta. Comprueba la conexión con OSRM e inténtalo más tarde.') from exc

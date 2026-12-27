from datetime import datetime
from engines import mapbox_live
from engines.route_traffic import NavigationProfiles
from typing import Literal
from zoneinfo import ZoneInfo
from fastapi import HTTPException
from pydantic import BaseModel, Field
from server.accounts import database


class Point(BaseModel):
    lon: float = Field(ge=-180,le=180,allow_inf_nan=False)
    lat: float = Field(ge=-90,le=90,allow_inf_nan=False)


class RouteRequest(BaseModel):
    origen: Point
    destino: Point
    dia: Literal['laboral','sabado','domingo'] | None = None
    hora: int | None = Field(None,ge=0,le=23)
    minuto: Literal[0,30] = 0


def lima():
    now=datetime.now(ZoneInfo("America/Lima"))
    day='domingo' if now.weekday()==6 else 'sabado' if now.weekday()==5 else 'laboral'
    return day, now.hour, 30 if now.minute>=30 else 0


def speeds(app, day, hour, minute=0):
    with database(app.state.traffic_db) as db:
        def at(h):
            return dict(db.execute('SELECT edge_id,speed FROM traffic_profiles WHERE dia=? AND hora=?',(day,h)))
        result=at(hour)
        if minute == 30:
            for k,v in at((hour+1)%24).items():
                if k in result:
                    result[k]=(v+result[k])/2
        return result


def install_routes(app):
    @app.post('/routes/optimize')
    def optimize(body:RouteRequest):
        today,h,m=lima()
        day=body.dia or today
        hour=h if body.hora is None else body.hora
        minute=m if body.hora is None else body.minuto
        o,d=body.origen,body.destino
        estimates = NavigationProfiles(app.state.profiles, day, hour, minute)
        if body.hora is None and body.dia is None:
            live=mapbox_live.current(o,d,estimates)
            if live:
                return dict(live,dia=day,hora=hour,minuto=minute)
        try:
            result=app.state.routing.optimize((o.lon,o.lat),(d.lon,d.lat),estimates)
            result.update(dia=day,hora=hour,minuto=minute)
            return result
        except (OSError,ValueError,KeyError,IndexError,TypeError) as exc:
            raise HTTPException(502,'No se pudo calcular la ruta. Comprueba la conexión con OSRM e inténtalo más tarde.') from exc

"""Isolated experimental trip planner. Virtual signals apply in both directions."""
import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from pyproj import Transformer
from shapely import transform
from shapely.geometry import LineString, Point as GeoPoint

from engines.local_simulation import local_route
from server.accounts import Account, current_account
from server.route_api import Point, speeds
from typing import Literal
from server.simulation_api import profile_for


class Signal(Point):
    rojo: int = Field(45, ge=5, le=180)
    verde: int = Field(35, ge=5, le=180)
    amarillo: int = Field(3, ge=2, le=10)


class Trip(BaseModel):
    origen: Point
    destino: Point
    dia: Literal['laboral','sabado','domingo'] | None = None
    hora: int | None = Field(None,ge=0,le=23)
    minuto: Literal[0,30] = 0
    velocidad: float | None = Field(None, ge=1, le=150, allow_inf_nan=False)
    semaforos: list[Signal] = Field(default_factory=list, max_length=100)


def candidates(app, body, profiles):
    coords = ';'.join(f'{p.lon},{p.lat}' for p in (body.origen, body.destino))
    url = (f'https://router.project-osrm.org/route/v1/driving/{coords}'
           '?alternatives=true&overview=full&geometries=geojson&annotations=nodes,distance,duration')
    try:
        with urlopen(Request(url, headers={'User-Agent': 'VesMove/2.0 experimental'}), timeout=12) as response:
            data = json.load(response)
    except (OSError, json.JSONDecodeError) as error:
        if isinstance(error, HTTPError) and error.code < 500 and error.code not in (408, 429):
            raise ValueError("OSRM no encontró una ruta") from error
        try:
            return [local_route(app, body.origen, body.destino, profiles)]
        except ValueError as offline:
            raise HTTPException(502, 'OSRM no está disponible y no hay una ruta local entre estos puntos.') from offline
    cache = {}
    results = []
    for route in data['routes']:
        result = app.state.routing.evaluate(route, 0, cache, profiles)
        if result['tiempo_estimado_s'] is not None:
            results.append(dict(result, fuente_ruta='osrm'))
    return results


def apply_signals(result, signals, project):
    line = transform(LineString(result['geometria']['coordinates']), project, interleaved=False)
    if line.length <= 0 or result['tiempo_base_s'] <= 0:
        return False
    events = []
    for i, signal in enumerate(signals):
        point = transform(GeoPoint(signal.lon, signal.lat), project, interleaved=False)
        if line.distance(point) <= 12:
            fraction = line.project(point) / line.length
            if 0 < fraction < 1:
                events.append(dict(id=i+1, fraccion=fraction, rojo=signal.rojo,
                                   verde=signal.verde, amarillo=signal.amarillo))
    events.sort(key=lambda event: event['fraccion'])
    moving = result['tiempo_base_s'] + result['demora_trafico_s']
    wait = 0
    for event in events:
        arrival = moving * event['fraccion'] + wait
        period = event['rojo'] + event['verde'] + event['amarillo']
        phase = arrival % period
        delay = 0
        if phase < event['rojo']:
            delay = event['rojo'] - phase
        elif phase >= event['rojo'] + event['verde']:
            delay = period - phase + event['rojo']
        event.update(llegada_s=arrival, espera_s=delay)
        wait += delay
    result.update(movimiento_s=moving, eventos=events, espera_virtual_s=wait, tiempo_estimado_s=moving + wait)
    return True


def install_vehicle(app):
    @app.post('/simulation/trip')
    def trip(body: Trip, account: Account = Depends(current_account)):
        profiles = (speeds(app,body.dia,body.hora,body.minuto)
                    if body.dia and body.hora is not None else profile_for(app, account.id))
        if profiles is None:
            raise HTTPException(409, 'Activa un horario primero.')
        try:
            project = Transformer.from_crs(4326, 32718, always_xy=True).transform
            routes = []
            for r in candidates(app,body,profiles):
                if not r.get('cobertura_trafico_pct') and r.get('fuente_ruta')!='local':
                    r['fuente_trafico']='sin_datos'
                if body.velocidad:
                    r['tiempo_base_s']=r['distancia_m']*3.6/body.velocidad
                    r['demora_trafico_s']=0
                if apply_signals(r,body.semaforos,project):
                    routes.append(r)
            routes.sort(key=lambda route: (route['tiempo_estimado_s'], route['distancia_m']))
            if not routes:
                raise ValueError('Sin rutas transitables')
            return {'rutas': routes, 'recomendada': 0, 'modo': 'experimental'}
        except (OSError, ValueError, KeyError, IndexError, TypeError) as exc:
            raise HTTPException(502, 'No se pudo preparar el recorrido. Revisa los puntos o inténtalo más tarde.') from exc

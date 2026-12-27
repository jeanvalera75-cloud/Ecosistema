"""Current travel times with explicit per-segment coverage. No trace or key logging."""
import math
import os
from threading import BoundedSemaphore, Lock
from time import monotonic
from collections import deque

import httpx
from engines.route_traffic import combine

pool = BoundedSemaphore(3)
lock = Lock()
recent = deque()


def candidate(route, profiles):
    length, duration = float(route['distance']), float(route['duration'])
    typical = float(route.get('duration_typical') or duration)
    if not all(x > 0 and math.isfinite(x) for x in (length, duration, typical)):
        raise ValueError("Tiempo o distancia inválidos")
    bands, extra = combine(route, profiles)
    timing = round(duration + extra, 3)
    live, estimated = bands.meters['mapbox'], bands.meters['horario']
    source = ('mixto' if estimated else 'mapbox') if live else ('horario' if estimated else 'sin_datos')
    steps = [{k: s[k] for k in ('geometry','maneuver','name','duration','distance') if k in s}
             for leg in route['legs'] for s in leg.get('steps', [])]
    summary = bands.summary()
    return dict(geometria=route['geometry'], distancia_m=length, tiempo_base_s=typical,
                tiempo_mapbox_s=duration, ajuste_horario_s=round(extra, 3),
                tiempo_estimado_s=timing, demora_trafico_s=round(max(0, timing-typical), 3),
                demora_semaforos_s=0, pasos=steps,
                cobertura_trafico_pct=summary['cobertura_mapbox_pct'],
                fuente_ruta='mapbox', fuente_trafico=source, **summary)


def current(origin, dest, profiles):
    token = os.getenv('VESMOVE_MAPBOX_TOKEN', '').strip()
    if not token or not pool.acquire(blocking=False):
        return None
    try:
        with lock:
            now = monotonic()
            while recent and recent[0] < now-60:
                recent.popleft()
            if len(recent) >= 30:
                return None
            recent.append(now)
        coords = ';'.join(f'{p.lon:.6f},{p.lat:.6f}' for p in (origin, dest))
        resp = httpx.get('https://api.mapbox.com/directions/v5/mapbox/driving-traffic/'+coords,
            params=dict(access_token=token, alternatives='true', geometries='geojson', overview='full',
                        steps='true', annotations='congestion,congestion_numeric,distance,duration', language='es'), timeout=5)
        resp.raise_for_status()
        routes = []
        for raw in resp.json()['routes']:
            try:
                option = candidate(raw, profiles)
                if option['fuente_trafico'] != 'sin_datos':
                    routes.append(option)
            except (KeyError, IndexError, ValueError, TypeError, ArithmeticError, AttributeError):
                continue
        if not any(r['fuente_trafico'] in ('mapbox', 'mixto') for r in routes):
            return None
        routes.sort(key=lambda r: (r['tiempo_estimado_s'], r['distancia_m']))
        source = routes[0]['fuente_trafico']
        # Keep the legacy provider value for 2.0 clients. New clients use each route's own source.
        return dict(rutas=routes, recomendada=0, fuente_trafico='simulado' if source=='horario' else 'mapbox',
                    modo={'mixto':'trafico_mixto','horario':'estimado','mapbox':'trafico_actual'}[source])
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        return None
    finally:
        pool.release()

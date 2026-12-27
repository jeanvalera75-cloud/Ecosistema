"""Live route candidates only for the current departure. No trace or key logging."""
import math
import os
from threading import BoundedSemaphore
from time import monotonic
from collections import deque
from threading import Lock
import httpx

pool=BoundedSemaphore(3)
lock=Lock()
recent=deque()

def current(origin,dest):
    token=os.getenv('VESMOVE_MAPBOX_TOKEN','').strip()
    if not token or not pool.acquire(blocking=False):
        return None
    try:
        with lock:
            now=monotonic()
            while recent and recent[0]<now-60:
                recent.popleft()
            if len(recent)>=30:
                return None
            recent.append(now)
        coords=';'.join(f'{p.lon:.6f},{p.lat:.6f}' for p in (origin,dest))
        resp=httpx.get('https://api.mapbox.com/directions/v5/mapbox/driving-traffic/'+coords,
            params=dict(access_token=token, alternatives='true', geometries='geojson',overview='full',
                        steps='true',annotations='congestion_numeric,distance,duration',language='es'),timeout=5)
        resp.raise_for_status()
        routes=[]
        for r in resp.json()['routes']:
            length, duration=float(r['distance']),float(r['duration'])
            if not (length>0 and duration>0 and math.isfinite(duration)): continue
            data=[(v,d) for leg in r['legs'] for v,d in zip(
                  leg['annotation']['congestion_numeric'],leg['annotation']['distance']) if v is not None]
            covered=sum(d for v,d in data)
            if not covered:continue
            typical=float(r.get('duration_typical') or duration)
            steps=[{k:s[k] for k in ('geometry','maneuver','name','duration','distance') if k in s}
                   for leg in r['legs'] for s in leg.get('steps',[])]
            routes.append(dict(geometria=r['geometry'],distancia_m=length,tiempo_base_s=typical,
              tiempo_estimado_s=duration,demora_trafico_s=max(0,duration-typical),
              demora_semaforos_s=0,pasos=steps,cobertura_trafico_pct=round(min(100,covered*100/length),1),
              fuente_ruta='mapbox',fuente_trafico='mapbox'))
        if routes:
            routes.sort(key=lambda r:r['tiempo_estimado_s'])
            return dict(rutas=routes,recomendada=0,fuente_trafico='mapbox',modo='trafico_actual')
    except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError, ArithmeticError):
        return None
    finally:
        pool.release()

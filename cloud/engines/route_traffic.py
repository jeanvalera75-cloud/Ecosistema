"""Traffic on navigation routes. Segment indexes refer to the full GeoJSON geometry."""
from math import hypot, isfinite

from shapely import STRtree
from shapely.geometry import Point


class RoadIndex:
    """One immutable UTM index per worker. Never match the opposite carriageway."""
    def __init__(self, project, lines, ids):
        self.project, self.ids = project, ids
        self.tree = STRtree(lines)

    def match(self, a, b):
        x, y = self.project(*a[:2])
        u, v = self.project(*b[:2])
        dx, dy = u - x, v - y
        length = hypot(dx, dy)
        if not 0.3 <= length <= 250:
            return None
        center = Point((x+u)/2, (y+v)/2)
        candidates = []
        for i in self.tree.query(center, predicate='dwithin', distance=12):
            line = self.tree.geometries[i]
            offset = line.project(center)
            p = line.interpolate(max(0, offset-3))
            q = line.interpolate(offset+3)
            vx, vy = q.x-p.x, q.y-p.y
            size = hypot(vx, vy)
            if size < .1:
                continue
            cosine = (dx*vx + dy*vy)/(length*size)
            if cosine < .85:
                continue
            # Long chords through a junction must also follow this road at both ends.
            if length > 45 and max(line.distance(Point(x,y)), line.distance(Point(u,v))) > 15:
                continue
            candidates.append((line.distance(center) + 10*(1-cosine), self.ids[i]))
        candidates.sort()
        if not candidates or (len(candidates)>1 and candidates[1][0]-candidates[0][0] < 1):
            return None
        return candidates[0][1]


class NavigationProfiles:
    """Per-request cache. The simulator continues to use its own 300 m profiles."""
    def __init__(self, engine, day, hour, minute):
        self.engine = engine
        self.day, self.hour, self.minute = day, hour, minute
        self.cache = {}
        self.matches = {}

    def get(self, eid):
        if eid not in self.engine.traffic.edges:
            return None
        if eid not in self.cache:
            value = self.engine.hourly(eid, self.day, self.hour)
            if self.minute == 30:
                value = (value + self.engine.hourly(eid, self.day, (self.hour+1)%24))/2
            self.cache[eid] = value
        return self.cache[eid]

    def match(self, a, b):
        key = tuple(a), tuple(b)
        if key not in self.matches:
            # Bound spatial work even on unusually long routes.
            if len(self.matches) >= 3000:
                return None
            self.matches[key] = self.engine.index.match(a,b)
        return self.matches[key]


class Bands:
    """Coalesce contiguous styles; do not duplicate geometry or expose provider keys."""
    def __init__(self):
        self.runs = []
        self.meters = dict(mapbox=0., horario=0., sin_datos=0.)

    def add(self, index, meters, source, level):
        if not isfinite(meters) or meters < 0:
            raise ValueError("Distancia inválida")
        self.meters[source] += meters
        last = self.runs[-1] if self.runs else None
        if last and (last['hasta'],last['fuente'],last['estado']) == (index,source,level):
            last['hasta'] += 1
        else:
            self.runs.append(dict(desde=index,hasta=index+1,fuente=source,estado=level))

    def summary(self):
        total = sum(self.meters.values())
        if not total:
            return {}
        live = round(self.meters['mapbox']*100/total,1)
        known = round((self.meters['mapbox']+self.meters['horario'])*100/total,1)
        return dict(tramos_trafico=self.runs, cobertura_mapbox_pct=live,
                    cobertura_horaria_pct=round(known-live,1), sin_datos_pct=round(100-known,1))


def provider_level(value, category):
    labels = {'low':'fluido', 'moderate':'moderado', 'heavy':'congestionado', 'severe':'severo'}
    if category in labels:
        return labels[category]
    return ('fluido' if value < 40 else 'moderado' if value < 60 else
            'congestionado' if value < 80 else 'severo')


def combine(route, profiles):
    """Keep the provider duration and account only for missing segments' incremental time."""
    coords = route['geometry']['coordinates']
    if route['geometry']['type'] != 'LineString' or len(coords) < 2:
        raise ValueError("Ruta inválida")
    bands = Bands()
    extra = 0.
    index = 0
    for leg in route['legs']:
        ann = leg['annotation']
        ds, ts = ann['distance'], ann['duration']
        values = ann.get('congestion_numeric') or [None]*len(ds)
        labels = ann.get('congestion') or [None]*len(ds)
        if not (len(ds) == len(values) == len(ts) == len(labels)):
            raise ValueError("Tramos incompatibles")
        for d, t, value, category in zip(ds, ts, values, labels):
            if index+1 >= len(coords) or not isfinite(t) or t < 0:
                raise ValueError("Duración o geometría inválida")
            if type(value) in (float,int) and 0 <= value <= 100:
                # Zero is an actual measurement. Never substitute an hourly estimate.
                bands.add(index, d, 'mapbox', provider_level(value, category))
            else:
                eid = profiles.match(coords[index], coords[index+1])
                speed = profiles.get(eid)
                if speed and speed > 0:
                    state = profiles.engine.traffic.state(eid, profiles)
                    bands.add(index, d, 'horario', state['estado'])
                    extra += max(0., 3.6*d/speed - t)
                else:
                    bands.add(index, d, 'sin_datos', 'desconocido')
            index += 1
    if index != len(coords)-1 or not sum(bands.meters.values()):
        raise ValueError("Geometría incompleta")
    return bands, extra

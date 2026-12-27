"""Perfiles sintéticos del corredor de Pastor Sevilla. No contienen sesiones."""
import hashlib
import json
import sqlite3
from contextlib import closing

from pyproj import Transformer
from shapely import transform, unary_union
from shapely.geometry import shape

from engines.route_traffic import RoadIndex


class ProfileEngine:
    def __init__(self, root, traffic):
        config = json.loads((root / 'data/config/traffic_profiles.json').read_text(encoding='utf-8'))
        self.config = config
        self.traffic = traffic
        features = json.loads((root / 'data/processed/tramos_dirigidos.geojson').read_text(encoding='utf-8'))['features']
        project = Transformer.from_crs(4326, 32718, always_xy=True).transform

        def main(feature):
            return 'pastor sevilla' in (feature['properties'].get('nombre') or '').lower()

        geometries = transform([shape(f['geometry']) for f in features], project, interleaved=False)
        self.index = RoadIndex(project, geometries, [f['properties']['id'] for f in features])
        corridor = unary_union([g for f, g in zip(features, geometries) if main(f)]).buffer(300)
        self.edges = {}
        self.geometry = {}
        for feature, geom in zip(features, geometries):
            props = feature['properties']
            eid = props['id']
            if eid not in traffic.edges:
                continue
            self.geometry[eid] = feature['geometry']
            if corridor.covers(geom):
                avenue = props['tipo'] in ('primary', 'secondary', 'tertiary')
                self.edges[eid] = 'pastor' if main(feature) else 'avenidas' if avenue else 'calles'

        def profiles():
            for eid, group in self.edges.items():
                base = traffic.reference(eid)
                variation = self.variation(eid)
                for day in config['dias']:
                    for hour in range(24):
                        yield eid, day, hour, self.speed(base, variation, group, day, hour)

        with closing(sqlite3.connect(traffic.db, timeout=20)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS traffic_profiles
                          (edge_id TEXT, dia TEXT, hora INTEGER, speed REAL NOT NULL,
                           PRIMARY KEY(edge_id,dia,hora))""")
            db.execute('DELETE FROM traffic_profiles')
            db.executemany('INSERT INTO traffic_profiles VALUES (?,?,?,?)', profiles())

    def hourly(self, eid, day, hour):
        """La navegación puede consultar una vía de VES sin ampliar la capa del simulador."""
        group = self.edges.get(eid)
        if not group:
            kind = self.traffic.edges[eid]['tipo'].removesuffix('_link')
            group = 'avenidas' if kind in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary') else 'calles'
        return self.speed(self.traffic.reference(eid), self.variation(eid), group, day, hour)

    @staticmethod
    def variation(eid):
        value = hashlib.sha256(eid.rsplit(':', 1)[0].encode()).hexdigest()
        return (int(value[:8], 16) % 11 - 5) / 100

    def speed(self, base, variation, group, day, hour):
        ratio = self.config[group][hour]
        factor = self.config['dias'][day]
        return round(base * min(1, max(.08, 1 - (1 - ratio)*factor + variation)), 2)

"""Perfiles sintéticos del corredor de Pastor Sevilla. No contienen sesiones."""
import hashlib
import json
import sqlite3
from contextlib import closing

from pyproj import Transformer
from shapely import transform, unary_union
from shapely.geometry import shape


class ProfileEngine:
    def __init__(self, root, traffic):
        config = json.loads((root / 'data/config/traffic_profiles.json').read_text(encoding='utf-8'))
        features = json.loads((root / 'data/processed/tramos_dirigidos.geojson').read_text(encoding='utf-8'))['features']
        project = Transformer.from_crs(4326, 32718, always_xy=True).transform

        def main(feature):
            return 'pastor sevilla' in (feature['properties'].get('nombre') or '').lower()

        geometries = transform([shape(f['geometry']) for f in features], project, interleaved=False)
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
                value = hashlib.sha256(eid.rsplit(':', 1)[0].encode()).hexdigest()
                variation = (int(value[:8], 16) % 11 - 5) / 100
                for day, factor in config['dias'].items():
                    for hour, ratio in enumerate(config[group]):
                        speed = base * min(1, max(.08, 1 - (1 - ratio) * factor + variation))
                        yield eid, day, hour, round(speed, 2)

        with closing(sqlite3.connect(traffic.db, timeout=20)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS traffic_profiles
                          (edge_id TEXT, dia TEXT, hora INTEGER, speed REAL NOT NULL,
                           PRIMARY KEY(edge_id,dia,hora))""")
            db.execute('DELETE FROM traffic_profiles')
            db.executemany('INSERT INTO traffic_profiles VALUES (?,?,?,?)', profiles())

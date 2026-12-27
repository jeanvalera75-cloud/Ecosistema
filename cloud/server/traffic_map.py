import time
from typing import Literal
from fastapi import Query
from server.route_api import speeds

from fastapi import Depends
from server.accounts import Account, current_account, database
from server.simulation_api import profile_for


def install_traffic_map(app):
    @app.get('/traffic-map')
    def traffic_map(account: Account = Depends(current_account),
                    dia:Literal['laboral','sabado','domingo']|None=None,
                    hora:int|None=Query(None,ge=0,le=23),minuto:int=Query(0,ge=0,le=59)):
        profiles = speeds(app,dia,hora,minuto) if dia and hora is not None else profile_for(app,account.id)
        if profiles is not None:
            ids = profiles.keys()
        else:
            now = time.time()
            with database(app.state.traffic_db) as db:
                ids = {r[0] for r in db.execute(
                    'SELECT DISTINCT edge_id FROM traffic_samples WHERE ts BETWEEN ? AND ?', (now-300, now))}
                ids.update(r[0] for r in db.execute('SELECT edge_id FROM pilot_samples WHERE expires>?', (now,)))
        result = []
        for eid in ids:
            geometry = app.state.profiles.geometry.get(eid)
            if not geometry:
                continue
            state = app.state.traffic.state(eid, profiles)
            state['grupo'] = app.state.profiles.edges.get(eid)
            if state['estado'] != 'desconocido':
                result.append({'type':'Feature', 'geometry':geometry, 'properties':state})
        for signal in app.state.engine.registry.values():
            result.append({'type':'Feature', 'geometry':{'type':'Point','coordinates':signal['coordenadas']},
                           'properties':{'id':signal['id'],'estado':'semaforo','fuente':'OSM','fase':'desconocida'}})
        return {'type':'FeatureCollection','features':result,'modo':'experimental'}

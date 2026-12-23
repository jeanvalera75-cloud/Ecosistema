"""Limited to the simulator. The district snapshot does not enforce turn restrictions."""
from math import hypot

import networkx as nx


def local_route(app, origin, destination, profiles):
    """Use a directed path only when the public routing service is unavailable."""
    geometry = app.state.profiles.geometry
    traffic = app.state.traffic
    network = nx.DiGraph()
    positions = {}
    for edge_id, edge in traffic.edges.items():
        if edge_id not in geometry or edge.get('acceso_osm') not in (None, 'yes', 'permissive'):
            continue
        speed = traffic.reference(edge_id)
        observed = min(speed, profiles.get(edge_id, speed))
        if observed <= 0 or edge['longitud_m'] <= 0:
            continue
        a, b = edge['origen'], edge['destino']
        length = edge['longitud_m']
        cost = length * 3.6 / observed
        if network.has_edge(a, b) and network[a][b]['time'] <= cost:
            continue
        coords = geometry[edge_id]['coordinates']
        positions[a], positions[b] = coords[0], coords[-1]
        network.add_edge(a, b, id=edge_id, length=length, time=cost, base=length * 3.6 / speed)

    def nearest(p):
        # Local equirectangular approximation at latitude 12° S.
        def meters(node):
            lon, lat = positions[node]
            return hypot((p.lon - lon) * 108750, (p.lat - lat) * 111195)
        node = min(positions, key=meters)
        if meters(node) > 100:
            raise ValueError("Punto fuera de la cobertura local")
        return node

    start, end = nearest(origin), nearest(destination)
    if start == end:
        raise ValueError("Los puntos están en la misma intersección")
    try:
        path = nx.shortest_path(network, start, end, weight='time')
    except nx.NetworkXNoPath as error:
        raise ValueError("Sin conexión entre los puntos") from error

    coords = [positions[start]]
    distance = base = delay = 0.0
    for a, b in zip(path, path[1:]):
        segment = network[a][b]
        coords.extend(geometry[segment['id']]['coordinates'][1:])
        distance += segment['length']
        base += segment['base']
        delay += segment['time'] - segment['base']
    return dict(fuente_ruta='local', distancia_m=round(distance, 2), tiempo_base_s=round(base, 2),
                demora_trafico_s=round(delay, 2), geometria=dict(type='LineString', coordinates=coords))

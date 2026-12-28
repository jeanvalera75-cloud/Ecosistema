"""Geometrías locales, búsqueda de lugares y asistente común."""
import json
import math
import os
import re
import unicodedata
from threading import Lock
from time import monotonic
from pathlib import Path
from urllib.parse import parse_qs, quote
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, HTTPException, Request as WebRequest, Query
from pydantic import BaseModel, Field
from typing import Literal
from server.accounts import Account, current_account
from functools import lru_cache
router = APIRouter()
root = Path(__file__).resolve().parents[1]
ARCHIVOS = ('distritos-lima.geojson', 'VillaElSalvador.roads.geojson')


def normalizar(nombre):
    texto = unicodedata.normalize('NFD', nombre)
    texto = ''.join(c for c in texto if not unicodedata.combining(c))
    return re.sub(r'^(?:av(?:enida)?\.?|calle|jiron|jr\.?)\s+', '',
                  ' '.join(texto.lower().split()))


def leer(archivo):
    path = root/'data'/('raw' if archivo.startswith('Villa') else 'catalog')/archivo
    return json.loads(path.read_text(encoding='utf-8-sig'))['features']


_bloqueo = Lock()
_cache = None
_caducidad = 0.0


def cargar():
    """Actualiza los GeoJSON cada cinco minutos por proceso."""
    global _cache, _caducidad
    with _bloqueo:
        if _cache is None or monotonic() >= _caducidad:
            _cache = construir_catalogo()
            _caducidad = monotonic() + 300
        return _cache


def construir_catalogo():
    distritos, vias = map(leer, ARCHIVOS)
    catalogo = {'distritos': [], 'vias': []}
    detalles = {'distritos': {}, 'vias': {}}
    for distrito in distritos:
        props = distrito['properties']
        if str(props['IDPROV']) != '1501':
            continue
        nombre = props['NOMBDIST']
        codigo = str(props['IDDIST'])
        item = dict(tipo='distrito', nombre=nombre, codigo=codigo, clave=normalizar(nombre),
                    alias=list(map(normalizar, props.get('alias', []))), lat=props['lat'], lon=props['lon'])
        catalogo['distritos'].append(item)
        detalles['distritos'][codigo] = dict(item, limite=distrito)

    capa = []
    for tramo in vias:
        geometria = tramo['geometry']
        puntos = geometria['coordinates']
        xs, ys = zip(*[(p[0], p[1]) for p in puntos])
        limites = min(xs), min(ys), max(xs), max(ys)
        capa.append((limites, dict(type='Feature', geometry=geometria, properties={})))
        nombre = tramo['properties'].get('name')
        if not isinstance(nombre, str) or not nombre.strip():
            continue
        clave = normalizar(nombre)
        if clave not in detalles['vias']:
            item = dict(tipo='via', clave=clave, nombre=nombre)
            catalogo['vias'].append(item)
            detalles['vias'][clave] = dict(item, tramos=[])
        detalles['vias'][clave]['tramos'].append(tramo)

    limites = [l for l, _ in capa]
    catalogo['bounds'] = [
        [min(l[1] for l in limites), min(l[0] for l in limites)],
        [max(l[3] for l in limites), max(l[2] for l in limites)],
    ]
    return catalogo, detalles, capa


def resolver(path, query):
    catalogo, detalles, capa = cargar()
    if path == '/mapa/catalogo':
        return catalogo
    if path == '/mapa/vias':
        parametros = parse_qs(query)
        oeste, sur, este, norte = map(float, parametros.get('bbox', [''])[0].split(','))
        zoom = float(parametros.get('zoom', [''])[0])
        if not all(map(math.isfinite, (oeste, sur, este, norte, zoom))) or oeste > este or sur > norte:
            raise ValueError
        features = [
            tramo for (x1, y1, x2, y2), tramo in capa
            if x1 <= este and x2 >= oeste and y1 <= norte and y2 >= sur
        ] if zoom >= 14 else []
        return dict(type='FeatureCollection', features=features)
    partes = path.split('/', 3)
    if len(partes) != 4:
        raise KeyError(path)
    _, _, grupo, codigo = partes
    return detalles[grupo][codigo]


@router.get('/mapa/{path:path}')
def mapa(path:str,request:WebRequest):
    try:
        return resolver('/mapa/'+path,request.url.query)
    except (ValueError, KeyError, TypeError, IndexError):
        raise HTTPException(404, 'No se encontró la zona o vía.') from None


@lru_cache(maxsize=1)
def indice():
    places={}
    for kind in ('establecimientos','calles'):
        for name,lat,lon,*rest in json.loads((root/'web'/f'vesmove_{kind}.json').read_text()):
            key=normalizar(name)
            if key and key not in places:
                places[key]=dict(name=name, lat=lat, lon=lon, tipo=kind, zona='Villa El Salvador')
    return places


@router.get('/places')
def places(q:str=Query(min_length=2,max_length=200)):
    term=normalizar(q)
    if not term: return []
    results=[]
    # Only match whole districts here. A partial name must not hide an address or place.
    term_d = re.sub(r'^distrito de ', '', term)
    term_d = re.sub(r',\s*lima(?:,\s*peru)?$', '', term_d)
    if not re.match(r'^(?:av(?:enida)?\.?|calle|jir[oó]n|jr\.?)\s', q.strip(), re.I):
        for d in cargar()[0]['distritos']:
            if term_d in (d['clave'], *d['alias']):
                results.append(dict(name=d['nombre'], tipo='distrito', codigo=d['codigo'],
                                    lat=d['lat'], lon=d['lon'], zona='Distrito de Lima · punto de referencia'))
                break
    keys=sorted((k for k in indice() if term in k),
                key=lambda k:(k!=term,not k.startswith(term),len(k),k))
    return (results+[indice()[k] for k in keys[:8]])[:8]


import threading
import time
from urllib.error import URLError
SCHEMA = {
    "type": "object",
    "properties": {
        "respuesta": {"type": "string"},
        "origen": {"type": ["string", "null"]},
        "destino": {"type": ["string", "null"]},
    },
    "required": ["respuesta", "origen", "destino"],
    "additionalProperties": False,
}
INSTRUCCIONES = (
    "Eres el asistente de movilidad de VesMove. Conversa en español y responde brevemente. "
    "Para planificar o comparar una ruta en Perú, extrae el origen y destino tal como los indicó "
    "el usuario, conservando los distritos y usando el historial para resolver referencias claras. "
    "Si la pregunta es sobre la ruta actual o una aclaración sin cambio de recorrido, "
    "devuelve destino y origen null. No repitas el destino anterior en una búsqueda nueva. "
    "Usa origen null si pide partir desde aquí o no da origen. No hagas un cuestionario previo. "
    "Si la petición no indica un destino identificable, usa destino null y responde al mensaje; "
    "si quiere rutas, explica cómo puede especificar el lugar en una frase. "
    "Si hay destino, explica que VesMove buscará coincidencias para calcular el recorrido. "
    "Nunca inventes vías, duración, distancia, tráfico, cierres ni coordenadas."
)
VENTANA = {}
BLOQUEO = threading.Lock()


def consultar(url, headers, datos=None):
    cuerpo = json.dumps(datos).encode() if datos is not None else None
    if cuerpo is not None:
        headers = {**headers, "Content-Type": "application/json"}
    with urlopen(Request(url, data=cuerpo, headers=headers), timeout=18) as respuesta:
        return json.load(respuesta)


def permitir(usuario):
    ahora = time.monotonic()
    with BLOQUEO:
        for clave, (inicio, _) in list(VENTANA.items()):
            if ahora - inicio >= 60:
                del VENTANA[clave]
        inicio, total = VENTANA.get(usuario, (ahora, 0))
        if total >= 6 or sum(cuenta for _, cuenta in VENTANA.values()) >= 45:
            return False
        VENTANA[usuario] = (inicio, total + 1)
        return True


class Message(BaseModel):
    role:Literal['user','assistant']
    content:str=Field(min_length=1,max_length=1600)

class Chat(BaseModel):
    mensajes:list[Message]=Field(min_length=1,max_length=10)

@router.post('/asistente/chat')
def chat(body:Chat, account:Account=Depends(current_account)):
    if body.mensajes[-1].role!='user':
        raise HTTPException(422, 'Falta tu mensaje.')
    if not permitir(account.id):
        raise HTTPException(429,'Espera un minuto antes de continuar.')
    entrada=[m.model_dump() for m in body.mensajes]
    clave_openai=os.getenv('OPENAI_API_KEY')
    if not clave_openai:
        text=body.mensajes[-1].content.strip()[:180]
        pair=re.search(r'(?:desde|de) (.+?) (?:hasta|hacia|a) (.+)',text,re.I)
        if pair:
            return dict(origen=pair[1],destino=pair[2],respuesta='Busco ambos puntos en el mapa.')
        goal=re.sub(r'^(?:ll[eé]vame|ir|ruta|quiero ir)(?: desde aqu[ií])? (?:a|hasta) (?:la |el )?', '',text,flags=re.I)
        if goal==text and not places(goal):
            return dict(origen=None,destino=None,respuesta='Prueba con «Desde Estación Villa El Salvador hasta Hospital de Emergencias» o escribe una avenida.')
        return dict(origen=None,destino=goal,respuesta='Voy a buscar ese destino.')
    try:
        modelo = consultar("https://api.openai.com/v1/responses", {
            "Authorization": f"Bearer {clave_openai}",
        }, {
            "model": os.getenv("OPENAI_MODEL", "gpt-4.1-mini"),
            "store": False,
            "instructions": INSTRUCCIONES,
            "input": entrada,
            "max_output_tokens": 400,
            "text": {"format": {"type": "json_schema", "name": "intencion_ruta", "strict": True, "schema": SCHEMA}},
        })
        respuesta = next(
            item["text"] for bloque in modelo.get("output", [])
            for item in bloque.get("content", []) if item.get("type") == "output_text"
        )
        resultado = json.loads(respuesta)
        if not isinstance(resultado["respuesta"], str) or not resultado["respuesta"].strip():
            raise ValueError
        for campo in ("origen", "destino"):
            valor = resultado[campo]
            if valor is not None and (not isinstance(valor, str) or not 0 < len(valor.strip()) <= 180):
                raise ValueError
        return resultado
    except (URLError,OSError,ValueError,StopIteration,KeyError,TypeError):
        raise HTTPException(502,'Prueba con el cálculo manual de rutas.') from None

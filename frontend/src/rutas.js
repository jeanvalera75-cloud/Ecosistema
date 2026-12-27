import {api} from './sesion'
import {horas,horaLima} from './trafico'
export function diaLima() {
  const dia = new Intl.DateTimeFormat('en-US',{timeZone:'America/Lima',weekday:'short'}).format(new Date())
  return dia==='Sun'?'domingo':dia==='Sat'?'sabado':'laboral'
}
const token = import.meta.env?.VITE_MAPBOX_TOKEN?.trim()

async function mapbox(ruta, parametros, signal) {
  if (!token?.startsWith('pk.')) throw new Error('Configura un token público de Mapbox para consultar rutas.')
  const query = new URLSearchParams({ ...parametros, access_token: token })
  const respuesta = await fetch(`https://api.mapbox.com${ruta}?${query}`, { signal })
  if (!respuesta.ok) throw new Error('Mapbox no pudo completar la consulta. Revisa el token y sus dominios autorizados.')
  return respuesta.json()
}

function normalizarLugar(texto) {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export function estacionVillaElSalvador(texto) {
  const nombre = normalizarLugar(texto)
  return /^(?:(?:lle[vb]ame|quiero ir|como llego|ruta) (?:desde aqui )?(?:a|hasta) (?:la )?)?(?:esta(?:cion|sion|vion|cionn)|metro|tren)(?: del (?:metro|tren))?(?: de)? villa el salvador(?: lima)?$/.test(nombre)
    || /^villa el salvador (?:estacion|metro|tren)$/.test(nombre)
}

export function puntoEstacionVillaElSalvador() {
  return estaciones[0]
}

const hospitalVES = {
  id: 'heves-lima',
  // Referencia institucional ASIS 2024, HEVES. No identifica una puerta de ingreso.
  geometry: { type: 'Point', coordinates: [-76.93444444, -12.23277778] },
  properties: {
    name: 'Hospital de Emergencias Villa El Salvador',
    place_formatted: 'Av. Pastor Sevilla y Av. 200 Millas, Villa El Salvador, Lima',
  },
}


// Centros de estación, Línea 1 de Lima. Coordenadas de las fichas de
// «Nombre (Metro de Lima y Callao)» en Wikipedia en español, orden sur-norte.
const estaciones = [
  ['Villa El Salvador', -76.933478, -12.207291],
  ['Parque Industrial', -76.939615, -12.196553],
  ['Pumacahua', -76.947039, -12.181746],
  ['Villa María', -76.950515, -12.169329],
  ['María Auxiliadora', -76.956437, -12.161106],
  ['San Juan', -76.965836, -12.156407],
  ['Atocongo', -76.979722, -12.151284],
  ['Jorge Chávez', -76.991113, -12.142479],
  ['Ayacucho', -76.996992, -12.134738],
  ['Cabitos', -77.00049, -12.127395],
  ['Angamos', -77.000276, -12.110863],
  ['San Borja Sur', -77.00167, -12.100961],
  ['La Cultura', -77.003868, -12.087207],
  ['Nicolás Arriola', -77.011027, -12.075208],
  ['Gamarra', -77.012323, -12.065133],
  ['Miguel Grau', -77.012795, -12.054242],
  ['El Ángel', -77.009911, -12.045893],
  ['Presbítero Maestro', -77.011735, -12.04178],
  ['Caja de Agua', -77.011156, -12.027572],
  ['Pirámide del Sol', -77.002787, -12.018149],
  ['Los Jardines', -77.005942, -12.006081],
  ['Los Postes', -77.009697, -11.997287],
  ['San Carlos', -77.006693, -11.984798],
  ['San Martín', -76.999783, -11.974597],
  ['Santa Rosa', -76.993475, -11.968279],
  ['Bayóvar', -76.987531, -11.959777],
].map(([nombre, lon, lat], indice) => ({
  id: indice === 0 ? 'estacion-villa-el-salvador-linea-1' : 'linea-1-' + indice,
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { name: 'Estación ' + nombre + ' · Línea 1', place_formatted: indice === 0 ? 'Villa El Salvador, Lima' : 'Lima' },
  clave: normalizarLugar(nombre),
}))

function destinoSimple(texto) {
  return normalizarLugar(texto)
    .replace(/^(?:lle[vb]ame|quiero ir|como (?:llego|llegar)|ruta|ir|voy)(?: desde aqui)? /, '')
    .replace(/^(?:al?|hasta|hacia|busca|busco) /, '').replace(/^(?:la|el) (?=estacion|hospital|metro|tren)/, '')
    .replace(/ (?:lima peru|lima|peru)$/, '')
    .replace(/\bves\b/g, 'villa el salvador')
    .replace(/\b(?:estasion|estavion|estacionn|estaciones)\b/g, 'estacion')
}

export function sugerirLugares(texto) {
  const destino = destinoSimple(texto)
  if (destino.length < 2 || /\b(?:desde|hasta|hacia|a)\b/.test(destino)) return []
  const resultados = []
  if ('heves'.startsWith(destino) || 'hospital de emergencias villa el salvador'.startsWith(destino)
    || /^(?:heves|hospital(?: (?:de )?emergencias?)?(?: de)?) villa el salvador$/.test(destino)) {
    resultados.push(hospitalVES)
  }
  const nombre = destino.replace(/\b(?:estacion|linea (?:1|uno)|metro|tren)\b/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^(?:de|del) /, '').replace(/^arriola$/, 'nicolas arriola')
    .replace(/^san juan de miraflores$/, 'san juan')
  if (['de', 'del'].includes(nombre) && destino.startsWith('estacion ')) return estaciones
  if ('estacion'.startsWith(destino) || (!nombre && /^(estacion|metro|tren|linea )/.test(destino))) return estaciones
  if (nombre.length >= 2) {
    resultados.push(...estaciones.filter(lugar => lugar.clave.includes(nombre)))
  }
  return resultados
}

export function lugaresDirectos(texto) {
  const destino = destinoSimple(texto)
  const exacto = [hospitalVES, ...estaciones].find(lugar =>
    normalizarLugar(nombreLugar(lugar)) === normalizarLugar(texto))
  if (exacto) return [exacto]
  if (estacionVillaElSalvador(texto)) return [puntoEstacionVillaElSalvador()]
  if (destino === 'hospital') return []
  if (/^(?:hospital|heves|estacion|metro|tren|linea (?:1|uno))\b| (?:metro|tren|estacion)$/.test(destino)) {
    return sugerirLugares(texto)
  }
  return []
}

export function lugarConocido(texto) {
  const opciones = lugaresDirectos(texto)
  return opciones.length === 1 ? opciones[0] : null
}

function coincideConBusqueda(lugar, consulta) {
  if (lugar.geometry?.type !== 'Point') return false
  const nombre = normalizarLugar(lugar.properties.name || '')
  const direccion = normalizarLugar(nombreLugar(lugar))
  if (/\bhospital\b/.test(consulta) && !/\bhospital\b/.test(nombre)) return false
  if (/\bestacion\b/.test(consulta) && !/\bestacion\b/.test(nombre)) return false
  if (/\b(?:villa el salvador|ves)\b/.test(consulta)) {
    const [lon, lat] = lugar.geometry.coordinates
    // Ventana de Lima y Callao para excluir homónimos de otras regiones.
    if (lon < -77.35 || lon > -76.5 || lat < -12.6 || lat > -11.5) return false
    if (!direccion.includes('villa el salvador') && !/\bves\b/.test(direccion) && !lugar.id?.startsWith('osm-')) return false
  }
  return true
}

function esConsultaDeLugar(consulta) {
  return /\b(hospital|clinica|estacion|colegio|universidad|mercado|mall|plaza|parque|terminal|aeropuerto|municipalidad|comisaria|centro comercial)\b/.test(consulta)
}

export function destinoDeLugar(texto) {
  const consulta = destinoSimple(texto)
  if (/\b(?:a|desde|hasta|hacia|pasando|evita)\b/.test(consulta)) return null
  if (!esConsultaDeLugar(consulta) || /^(?:como|donde|cuando|que|cuanto|hay|busca|busco|de)\b/.test(consulta)) return null
  return consulta
}

export async function buscarLugares(nombre, cerca, signal) {
  const locales = lugaresDirectos(nombre)
  if (locales.length) return locales
  const punto = nombre.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/)
  if (punto) {
    const [, lat, lng] = punto.map(Number)
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error('Las coordenadas están fuera de rango.')
    return [{ id: nombre, geometry: { coordinates: [lng, lat] }, properties: { name: nombre } }]
  }
  const consulta = destinoSimple(nombre) || normalizarLugar(nombre)
  try {
    const opciones=await api('/places?q='+encodeURIComponent(nombre),null,signal)
    if(opciones.length) return opciones.map(({name,lat,lon})=>({
      id:'ves-'+lat+'-'+lon,geometry:{type:'Point',coordinates:[lon,lat]},properties:{name,place_formatted:'Villa El Salvador'}
    }))
  } catch {signal?.throwIfAborted()}
  const limites = '-77.35,-12.6,-76.5,-11.5'
  const esLugar = esConsultaDeLugar(consulta)
  let errorMapa
  let direcciones = []
  try {
    const datos = await mapbox('/search/geocode/v6/forward', {
      q: consulta, country: 'pe', language: 'es', limit: 5, autocomplete: 'false',
      bbox: limites, proximity: cerca?.join(',') || '-76.937,-12.213',
    }, signal)
    direcciones = datos.features.filter(lugar => coincideConBusqueda(lugar, consulta))
    if (direcciones.length && !esLugar) return direcciones
  } catch (error) {
    signal?.throwIfAborted()
    errorMapa = error
  }

  // Solo al confirmar la consulta. Photon recibe el nombre y el área de Lima.
  const photon = import.meta.env?.VITE_PHOTON_URL || 'https://photon.komoot.io/api/'
  const parametros = new URLSearchParams({ q: consulta, bbox: limites, limit: 6 })
  try {
    const limite = AbortSignal.any && AbortSignal.timeout && signal
      ? AbortSignal.any([signal, AbortSignal.timeout(6500)]) : signal
    const respuesta = await fetch(photon + '?' + parametros, { signal: limite })
    if (!respuesta.ok) throw new Error('Servicio de lugares no disponible.')
    const datos = await respuesta.json()
    const lugares = datos.features.filter(item => item.properties.name).map(({ geometry, properties: p }) => ({
      id: 'osm-' + p.osm_type + p.osm_id,
      geometry,
      properties: {
        name: p.name,
        place_formatted: [...new Set([p.street, p.locality, p.district, p.city].filter(Boolean))].join(', '),
      },
    })).filter(lugar => coincideConBusqueda(lugar, consulta))
    const unicos = new Map()
    for (const lugar of [...lugares, ...direcciones]) {
      const clave = lugar.properties.mapbox_id || lugar.id
      unicos.set(clave, lugar)
    }
    return [...unicos.values()].slice(0, 8)
  } catch {
    signal?.throwIfAborted()
    if (direcciones.length) return direcciones
    throw errorMapa || new Error('No se pudo consultar lugares. Intenta de nuevo.')
  }
}

export async function calcularRutas(origen,destino,signal,slot=horaLima(),dia=diaLima(),simulador=false) {
  const point=([lon,lat])=>({lon,lat})
  const horario={dia,hora:Math.floor(slot/2),minuto:slot%2*30}
  const actual=!simulador&&dia===diaLima()&&slot===horaLima()
  const body={origen:point(origen),destino:point(destino),...(actual?{}:horario)}
  if(simulador) await api('/simulation/select',{dia,hora:horario.hora,activo:true},signal)
  const datos=await api(simulador?'/simulation/trip':'/routes/optimize',body,signal)
  const rutas=datos.rutas.filter(r=>r.tiempo_estimado_s>0).map(r=>({
    origen,destino,dia,slot,plan:r,distance:r.distancia_m,duration:r.tiempo_base_s,geometry:r.geometria,
    legs:[{steps:r.pasos?.length?r.pasos:[{geometry:r.geometria,duration:r.tiempo_base_s,distance:r.distancia_m,name:'Recorrido'}]}],
    duracionEstimada:r.tiempo_estimado_s,demora:r.demora_trafico_s,cobertura:r.cobertura_trafico_pct??0,
    horaTrafico:horas[slot],fuente:datos.fuente_trafico==='mapbox'?'Mapbox · tráfico actual':r.fuente_ruta==='local'?'Simulación local':'OSRM · estimación por horario'
  }))
  if(!rutas.length) throw new Error('No encontramos una ruta transitable.')
  return rutas
}

export function ubicacionActual() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Tu navegador no admite ubicación.'))
    navigator.geolocation.getCurrentPosition(resolve, () => {
      reject(new Error('Permite el acceso a tu ubicación o escribe un punto de partida.'))
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
  })
}

export function coordenadas({ coords }) {
  return [coords.longitude, coords.latitude]
}

export function nombreLugar(lugar) {
  const { full_address, name, place_formatted } = lugar.properties
  return full_address || [name, place_formatted].filter(Boolean).join(', ')
}

export function distanciaAlTramo(mapa, posicion, linea) {
  const escala = Math.cos(posicion[1] * Math.PI / 180)
  let distancia = Infinity
  for (let i = 1; i < linea.length; i++) {
    const [a, b] = linea.slice(i - 1, i + 1)
    const x = (b[0] - a[0]) * escala
    const y = b[1] - a[1]
    const t = Math.max(0, Math.min(1, (((posicion[0] - a[0]) * escala * x) +
      (posicion[1] - a[1]) * y) / (x * x + y * y || 1)))
    distancia = Math.min(distancia, mapa.distance([posicion[1], posicion[0]],
      [a[1] + y * t, a[0] + (b[0] - a[0]) * t]))
  }
  return distancia
}

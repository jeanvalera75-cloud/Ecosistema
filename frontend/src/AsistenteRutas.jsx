import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import L from 'leaflet'
import { FaLocationArrow, FaRobot, FaRoute } from 'react-icons/fa6'
import { guardarViaje } from './sesion'
import { buscarLugares, calcularRutas, diaLima, coordenadas, distanciaAlTramo, nombreLugar, ubicacionActual, lugaresDirectos, destinoDeLugar } from './rutas'
import { sugerirHora } from './estimarTrafico'
import { horas, horaLima } from './trafico'
import { coberturaRuta, niveles, trazosRuta } from './traficoRuta'
import './AsistenteRutas.css'

const api = ""
const bienvenida = { role: 'assistant', content: 'Escríbeme, por ejemplo, «Llévame desde aquí a la avenida Pastor Sevilla, Villa El Salvador».' }

export default function AsistenteRutas({ acciones, mapaRef, sesion, abrirAcceso, alBuscarRuta, panel, mostrarPanel, origenGps, alSimular, destinoMapa, actualizarGps, ubicando }) {
  const lanzador = useRef(null)
  const chat = panel === 'chat'
  const abierto = chat || panel === 'rutas'

  function cerrar() {
    mostrarPanel(null)
    const boton = chat ? lanzador.current : document.getElementById('vesmove-boton-rutas')
    boton?.focus({ preventScroll: true })
  }

  return (
    <>
      {!alSimular && createPortal(<button ref={lanzador} className="vm-rutas-lanzador" type="button"
        aria-label={chat ? 'Cerrar asistente de rutas' : 'Abrir asistente de rutas'} aria-expanded={chat}
        onClick={() => chat ? cerrar() : mostrarPanel('chat')}>
        <FaRobot aria-hidden="true" />
      </button>, acciones || document.body)}
      {sesion
        ? <AsistenteConSesion usuario={sesion.user.id} enMapa={Boolean(acciones)} mapaRef={mapaRef} alBuscarRuta={alBuscarRuta} abierto={abierto}
            chat={chat} cerrar={cerrar} origenGps={origenGps} alSimular={alSimular} destinoMapa={destinoMapa}
            actualizarGps={actualizarGps} ubicando={ubicando} />
        : abierto && <PanelRutas enMapa={Boolean(acciones)} chat={chat} cerrar={cerrar}>
            <p>Inicia sesión para consultar rutas.</p>
            <button type="button" className="vm-rutas-primario" onClick={abrirAcceso}>Iniciar sesión</button>
          </PanelRutas>}
    </>
  )
}

function PanelRutas({ enMapa, chat, cerrar, children }) {
  const titulo = chat ? 'Asistente de rutas' : 'Calcular ruta'
  const contenido = (
    <section className="vm-rutas-panel" aria-label={titulo} id={chat ? 'vesmove-chat' : 'vesmove-rutas-manuales'}
      onKeyDown={evento => { if (evento.key === 'Escape') cerrar() }}>
      <header>
        <h2>{chat ? <FaRobot aria-hidden="true" /> : <FaRoute aria-hidden="true" />}{titulo}</h2>
        <button type="button" onClick={cerrar} aria-label={chat ? 'Cerrar chat' : 'Cerrar rutas'}>×</button>
      </header>
      {children}
    </section>
  )
  return enMapa ? contenido : createPortal(contenido, document.body)
}

const formatoKm = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 1 })

function resumenRuta(ruta) {
  return `${formatoKm.format(ruta.distance / 1000)} km · ${Math.max(1, Math.round((ruta.duracionEstimada ?? ruta.duration) / 60))} min estimados`
}

function duracionBreve(segundos) {
  const total = Math.max(1, Math.round(segundos))
  const min = Math.floor(total / 60)
  const seg = total % 60
  return [min && min + ' min', seg && seg + ' s'].filter(Boolean).join(' ')
}

function LeyendaRuta({ plan }) {
  const fuentes = coberturaRuta(plan)
  if (!fuentes.length) return null
  return <section className="vm-cobertura" aria-label="Tráfico por tramo">
    <strong>Tráfico por tramo</strong>
    {fuentes.map(({ id, nombre, porcentaje }) =>
      <span className="vm-fuente" key={id}>
        <i aria-hidden="true" className={'vm-' + id} />
        {nombre}<b>{porcentaje.toLocaleString('es-PE')} %</b>
      </span>)}
    {plan.sin_datos_pct !== 100 && <small className="vm-niveles">
      {Object.entries(niveles).filter(([id]) => id !== 'desconocido').map(([id, [etiqueta, color]]) =>
        <span key={id}><i style={{ backgroundColor: color }} aria-hidden="true" />{etiqueta}</span>)}
    </small>}
    {plan.cobertura_horaria_pct > 0 && <small>Las líneas discontinuas muestran estimaciones según el día y la hora de Lima.</small>}
  </section>
}

function prepararHistorial(mensajes, nuevo, destinoActual, ruta) {
  const recientes = mensajes.filter(mensaje => mensaje !== bienvenida).slice(-7)
  while (recientes[0]?.role === 'assistant') recientes.shift()
  const historial = recientes.map(({ role, content }) => ({ role, content: content.slice(0, 600) }))
  if (ruta && destinoActual) {
    historial.push({
      role: 'assistant',
      content: `Ruta seleccionada a ${nombreLugar(destinoActual)} · ${resumenRuta(ruta)}`.slice(0, 600),
    })
  }
  return [...historial, nuevo]
}

function consultarRecorrido(mensaje, ruta, lugar, sugerencia) {
  const pregunta = mensaje.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/^y /, '')
    .replace(/ (?:hasta alli|hasta alla|para llegar|hasta ahi|en esa ruta|por favor)$/, '')
  const tiempo = /^(?:cuanto (?:tiempo )?(?:demora|tarda|demoro|tardo|es)|cuanto tiempo|cuantos (?:km|kms|kl|kilometros|minutos)(?: son| hay)?|(?:que |cual es la )?distancia|cuanto mide la ruta)$/
  const trafico = /^(?:(?:a que hora|cuando) (?:hay menos trafico|conviene salir|es mejor salir|debo salir|salgo)|(?:como esta |que tal |hay |el )?trafico|mejor hora(?: para salir)?)$/
  if (!tiempo.test(pregunta) && !trafico.test(pregunta)) return null
  if (!ruta || !lugar) return 'Primero elige un destino para calcular la ruta.'
  const resumen = `Recorrido total a ${nombreLugar(lugar)} · ${resumenRuta(ruta)}.`
  if (tiempo.test(pregunta)) return resumen
  if (ruta.plan?.tramos_trafico?.length) {
    const desglose = coberturaRuta(ruta.plan).map(f => f.nombre+' '+f.porcentaje.toLocaleString('es-PE')+' %')
    return resumen + ' ' + desglose.join(' · ') + '.'
  }
  if (ruta.fuente?.startsWith('Mapbox')) return resumen+' Tiempo estimado con tráfico actual de Mapbox.'
  if (!ruta.cobertura || !ruta.horaTrafico) return resumen + ' Faltan datos para comparar horarios.'
  const demora = Math.round(ruta.demora / 60)
  const estimacion = ` A las ${ruta.horaTrafico}, la simulación estima ${demora} min adicionales en los tramos cubiertos.`
  const consejo = sugerencia
    ? ` Si sales a las ${sugerencia.hora}, podrías ahorrar ${sugerencia.ahorro} min.`
    : ' Sin otra hora recomendada por ahora.'
  return resumen + estimacion + consejo
}

function AsistenteConSesion({ usuario, enMapa, mapaRef, alBuscarRuta, abierto, chat, cerrar, origenGps, alSimular, destinoMapa, actualizarGps, ubicando }) {
  const [mensajes, setMensajes] = useState([bienvenida])
  const [texto, setTexto] = useState('')
  const [origen, setOrigen] = useState('')
  const [puntoElegido, setPuntoElegido] = useState(null)
  const [marcando, setMarcando] = useState(false)
  const eligiendo = abierto && !chat && !ubicando ? marcando : false
  const [destino, setDestino] = useState('')
  const [ultimoLugar, setUltimoLugar] = useState(null)
  if (destinoMapa !== ultimoLugar) {
    setUltimoLugar(destinoMapa)
    if (destinoMapa) setDestino(nombreLugar(destinoMapa))
  }
  const [lugares, setLugares] = useState([])
  const [rutas, setRutas] = useState([])
  const [dia,setDia] = useState(diaLima)
  const [slotTrafico, setSlotTrafico] = useState(horaLima)
  const [origenes, setOrigenes] = useState([])
  const ultimoRecalculo = useRef(0)
  const [indice, setIndice] = useState(0)
  const [gps, setGps] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState('')
  const [navegando, setNavegando] = useState(false)
  const [paso, setPaso] = useState(0)
  const [desvio, setDesvio] = useState(false)
  const [llegada, setLlegada] = useState(null)
  const comienzoRef = useRef(null)
  const viajeGps = useRef(null)
  const candidatoRef = useRef(null)
  const inicioRef = useRef(null)
  const destinoRef = useRef(null)
  const solicitudRef = useRef(null)
  const historialRef = useRef(null)
  const campoRef = useRef(null)
  const activa = rutas[indice]
  const opcionesRef = useRef(null)
  useEffect(() => {
    const opciones = opcionesRef.current
    if (!abierto || !opciones || chat || navegando || alSimular) return
    const panel = opciones.closest('.vm-rutas-panel')
    if (panel) panel.scrollTop += opciones.getBoundingClientRect().top - panel.getBoundingClientRect().top - 54
  }, [rutas, abierto, chat, navegando, alSimular])

  function limpiarRecorrido() {
    solicitudRef.current?.abort()
    setOcupado(false)
    reiniciarRuta()
  }

  function reiniciarRuta() {
    setMensajes([bienvenida])
    setAviso('')
    setOrigen('')
    setPuntoElegido(null)
    setMarcando(false)
    setDestino('')
    setTexto('')
    setNavegando(false)
    setOrigenes([])
    ultimoRecalculo.current = 0
    setRutas([])
    setLugares([])
    setLlegada(null)
    setDesvio(false)
    setGps(null)
    setPaso(0)
    setIndice(0)
    candidatoRef.current = null
    inicioRef.current = null
    destinoRef.current = null
    comienzoRef.current = null
    viajeGps.current = null
  }

  useEffect(() => {
    function cambiarSeleccion() {
      limpiarRecorrido()
    }

    window.addEventListener('vesmove:seleccion-mapa', cambiarSeleccion)
    return () => {
      window.removeEventListener('vesmove:seleccion-mapa', cambiarSeleccion)
      solicitudRef.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (chat && window.matchMedia('(pointer: fine)').matches) campoRef.current?.focus({ preventScroll: true })
  }, [chat])
  useEffect(() => {
    historialRef.current?.scrollTo(0, historialRef.current.scrollHeight)
  }, [mensajes, abierto])
  useEffect(() => {
    const mapa = mapaRef.current
    if (!mapa || !activa) return
    const trazos = trazosRuta(activa.plan)
    const capas = L.featureGroup(rutas.map((ruta, i) => L.geoJSON(ruta.geometry, {
      interactive: false,
      style: i === indice
        ? {color: trazos.length ? '#233f59' : '#00797b', weight: trazos.length ? 9 : 7}
        : {color:'#7461bd', opacity:.65, weight:4},
    }))).addTo(mapa)
    capas.getLayers()[indice].bringToFront()
    for (const { lineas, nombre, color, fuente } of trazos) {
      L.polyline(lineas, {
        color, weight: 6, dashArray: fuente === 'horario' ? '10 6' : undefined,
        lineCap: 'butt', smoothFactor: 0, bubblingMouseEvents: false,
      }).bindTooltip(nombre, { sticky: true }).addTo(capas)
    }
    if (trazos.length) {
      const linea = activa.geometry.coordinates
      const agregarPin = (punto, etiqueta, clase) => {
        const icon = L.divIcon({className:'vm-ruta-pin ' + clase, html:etiqueta, iconSize:[24,24], iconAnchor:[12,12]})
        L.marker([punto[1],punto[0]], {icon, title: clase === 'inicio' ? 'Origen' : 'Destino'}).addTo(capas)
      }
      if (!puntoElegido && !navegando) agregarPin(linea[0], 'A', 'inicio')
      agregarPin(linea.at(-1), 'B', 'fin')
    }
    function encuadrar() {
      if (!navegando) mapa.fitBounds(capas.getBounds(), { padding: [28, 28], maxZoom: 17, animate: false })
    }
    encuadrar()
    mapa.on('resize', encuadrar)
    return () => {
      mapa.off('resize', encuadrar)
      capas.remove()
    }
  }, [mapaRef, rutas, indice, activa, navegando, puntoElegido])

  function fijarOrigen(lat, lng, precision = null) {
    limpiarRecorrido()
    setDestino(destino)
    const texto = lat.toFixed(6) + ', ' + lng.toFixed(6)
    setOrigen(texto)
    setPuntoElegido({ lat, lng, texto, precision })
  }

  const aplicarOrigen = useEffectEvent(fijarOrigen)
  const aplicarDestino = useEffectEvent(({lat,lng}) => {
    limpiarRecorrido()
    setPuntoElegido(puntoElegido)
    setOrigen(origen)
    setDestino(lat.toFixed(6) + ', ' + lng.toFixed(6))
  })
  useEffect(() => {
    if (origenGps) aplicarOrigen(origenGps.lat, origenGps.lng, origenGps.precision)
  }, [origenGps])

  useEffect(() => {
    if (!abierto || chat) setMarcando(false)
  }, [abierto, chat])

  useEffect(() => {
    const mapa = mapaRef.current
    if (!mapa || !eligiendo) return
    const superficie = mapa.getContainer()
    superficie.classList.add('vm-marcar-origen')
    function elegir({ latlng }) {
      if (eligiendo === 'destino') aplicarDestino(latlng)
      else aplicarOrigen(latlng.lat, latlng.lng)
    }
    mapa.on('click', elegir)
    return () => {
      superficie.classList.remove('vm-marcar-origen')
      mapa.off('click', elegir)
    }
  }, [mapaRef, eligiendo])

  useEffect(() => {
    const mapa = mapaRef.current
    if (!mapa || !puntoElegido || navegando) return
    const { lat, lng, precision } = puntoElegido
    const marcador = L.marker([lat, lng], {
      icon: L.divIcon({ className: 'vm-punto-origen', iconSize: [22, 22] }),
      title: 'Origen', draggable: abierto && !chat && !ocupado && !ubicando,
    }).addTo(mapa)
    marcador.bindTooltip(precision === null ? 'Origen elegido' : 'Origen GPS')
    marcador.on('dragend', () => {
      const posicion = marcador.getLatLng()
      aplicarOrigen(posicion.lat, posicion.lng)
    })
    return () => marcador.remove()
  }, [mapaRef, puntoElegido, abierto, chat, navegando, ocupado, ubicando])

  useEffect(() => {
    if (!gps || !mapaRef.current) return
    const marcador = L.circleMarker([gps[1], gps[0]], {
      radius: 9, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1,
    }).addTo(mapaRef.current).bindTooltip('Tu ubicación')
    return () => marcador.remove()
  }, [gps, mapaRef])

  const recalcularSiEsNecesario = useEffectEvent(posicion => {
    if (ocupado || Date.now() - ultimoRecalculo.current < 30000) return
    ultimoRecalculo.current = Date.now()
    iniciar(true, posicion)
  })

  const revisarZona = useEffectEvent((posicion,metros) => {
    // Reconsultar desde el GPS al cambiar de franja o tras avanzar 1 km.
    if (horaLima() !== slotTrafico || metros >= 1000) recalcularSiEsNecesario(posicion)
  })

  useEffect(() => {
    if (!navegando || !activa) return
    const mapa = mapaRef.current
    const pasos = activa.legs.flatMap(tramo => tramo.steps)
    const linea = activa.geometry.coordinates
    const final = linea.at(-1)
    let actual = 0
    let desvios = 0
    let llegadas = 0
    let vigente = true
    let ultimaLectura = -1
    const vigilancia = navigator.geolocation.watchPosition(posicion => {
      if (!vigente || !destinoRef.current || posicion.timestamp <= ultimaLectura) return
      ultimaLectura = posicion.timestamp
      const precision = posicion.coords.accuracy
      if (!Number.isFinite(precision) || precision > 40) {
        desvios = 0
        llegadas = 0
        setAviso('La señal GPS es imprecisa. Esperando una mejor ubicación.')
        return
      }
      const punto = coordenadas(posicion)
      setGps(punto)
      const ubicacion = [punto[1], punto[0]]
      const viaje = viajeGps.current
      if (viaje) {
        const tramo = mapa.distance(viaje.anterior, ubicacion)
        const segundos = (posicion.timestamp - viaje.instante) / 1000
        // Ignora el ruido en reposo y los saltos imposibles del receptor.
        if (segundos > 0 && tramo > Math.max(7,precision*.6)) {
          if (tramo <= 60*segundos + precision) viaje.metros += tramo
          viaje.anterior = ubicacion
          viaje.instante = posicion.timestamp
        }
      }
      mapa.setView(ubicacion, Math.max(mapa.getZoom(), 16), { animate: false })

      // Evita recalcular por un único salto de GPS o terminar en una calle paralela.
      const distancia = distanciaAlTramo(mapa, punto, linea)
      const fuera = distancia > Math.max(35, precision * 1.5)
      desvios = fuera ? desvios + 1 : 0
      setDesvio(desvios >= 2)
      if (fuera) {
        llegadas = 0
        if (desvios >= 2) recalcularSiEsNecesario(posicion)
        return
      }
      setAviso('')
      let cerca = Infinity
      for (let i = actual; i < pasos.length; i++) {
        const metros = distanciaAlTramo(mapa, punto, pasos[i].geometry.coordinates)
        if (metros + 5 < cerca) {
          cerca = metros
          actual = i
          if (cerca < 5) break
        }
      }
      setPaso(actual)
      const enDestino = precision <= 20 && distancia <= 20 &&
        actual >= pasos.length - 2 && mapa.distance(ubicacion, [final[1], final[0]]) <= 20
      llegadas = enDestino ? llegadas + 1 : 0
      if (llegadas < 2) {
        const origen = inicioRef.current?.punto
        if (origen && !enDestino) revisarZona(posicion,mapa.distance(ubicacion,[origen[1],origen[0]]))
        return
      }
      vigente = false
      const resumen = {
        destino: nombreLugar(destinoRef.current),
        ruta: activa,
        minutos: Math.max(1, Math.round((Date.now() - comienzoRef.current) / 60000)),
      }
      guardarViaje('real',viaje?.origen ?? inicioRef.current,{nombre:resumen.destino,punto:destinoRef.current.geometry.coordinates},
        viaje?.metros || activa.distance,(Date.now()-comienzoRef.current)/1000).catch(()=>setAviso('No se pudo guardar este recorrido.'))
      limpiarRecorrido()
      setLlegada(resumen)
      setMensajes([{ role: 'assistant',
        content: `Llegaste a ${resumen.destino}. Tu ruta era de ${resumenRuta(resumen.ruta)}. Tiempo transcurrido: ${resumen.minutos} min.`,
      }])
    }, () => {
      if (!vigente) return
      setAviso('Se perdió el acceso al GPS. Activa la ubicación e inicia de nuevo.')
      setNavegando(false)
    }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 18000 })
    return () => {
      vigente = false
      navigator.geolocation.clearWatch(vigilancia)
    }
  }, [activa, mapaRef, navegando])

  async function ejecutar(operacion) {
    solicitudRef.current?.abort()
    const solicitud = new AbortController()
    solicitudRef.current = solicitud
    setOcupado(true)
    setAviso('')
    try {
      await operacion(solicitud.signal)
    } catch (error) {
      if (!solicitud.signal.aborted) setAviso(error.message || 'No se pudo completar la consulta.')
    } finally {
      if (!solicitud.signal.aborted) setOcupado(false)
    }
  }

  async function origenActual(signal) {
    const posicion = await ubicacionActual()
    signal.throwIfAborted()
    const punto = coordenadas(posicion)
    setGps(punto)
    return { punto, nombre: 'Tu ubicación', gps: true }
  }

  async function buscarRecorrido(nombre, objetivo, signal) {
    if (!nombre.trim()) {
      await ofrecerDestinos(null, objetivo, signal)
      return
    }
    const opciones = await buscarLugares(nombre.trim(), gps, signal)
    signal.throwIfAborted()
    if (!opciones.length) throw new Error('No encontramos el punto de partida. Indica también el distrito.')
    if (opciones.length > 1) {
      setOrigenes(opciones)
      return
    }
    await elegirOrigen(opciones[0], objetivo, signal)
  }

  async function elegirOrigen(lugar, objetivo, signal) {
    const partida = { punto: lugar.geometry.coordinates, nombre: nombreLugar(lugar), gps: false }
    setOrigen(partida.nombre)
    setOrigenes([])
    await ofrecerDestinos(partida, objetivo, signal)
  }

  async function ofrecerDestinos(partida, nombre, signal) {
    const opciones = destinoMapa && nombre === nombreLugar(destinoMapa)
      ? [destinoMapa] : await buscarLugares(nombre, partida?.punto, signal)
    signal.throwIfAborted()
    if (!opciones.length) throw new Error('No encontramos ese destino. Escribe una dirección o agrega el distrito.')
    candidatoRef.current = partida
    if (opciones.length === 1) {
      await elegirDestino(opciones[0], signal)
      return
    }
    setLugares(opciones)
  }

  async function elegirDestino(lugar, signal) {
    const punto = lugar.geometry.coordinates
    const partida = candidatoRef.current ?? await origenActual(signal)
    const resultados = await calcularRutas(partida.punto,punto,signal,slotTrafico,dia,!!alSimular)
    signal.throwIfAborted()
    inicioRef.current = partida
    destinoRef.current = lugar
    setDestino(nombreLugar(lugar))
    setLugares([])
    setLlegada(null)
    setDesvio(false)
    setPaso(0)
    setIndice(0)
    setRutas(resultados)
    const principal = resultados[0]
    setMensajes(actuales => [...actuales, {
      role: 'assistant',
      content: `Hasta ${nombreLugar(lugar)} · ${resumenRuta(principal)}. ${resultados.length > 1
        ? 'Puedes comparar las alternativas en el mapa.' : 'Ya puedes ver el recorrido en el mapa.'}`,
    }])
    if (!['', 'mapa', 'rutas', 'trafico', 'simulador'].includes(window.location.hash.slice(1))) window.location.hash = 'mapa'
  }

  const abrirViaje = useEffectEvent(t=>{
    sessionStorage.removeItem('vmViaje')
    limpiarRecorrido()
    alBuscarRuta()
    const inicio=t.origin.lat+', '+t.origin.lon
    const fin=t.destination.lat+', '+t.destination.lon
    setOrigen(inicio)
    setDestino(fin)
    ejecutar(signal=>buscarRecorrido(inicio,fin,signal))
  })
  useEffect(()=>{
    const saved=sessionStorage.getItem('vmViaje')
    if (!saved || !abierto || chat) return
    let t
    try { t=JSON.parse(saved) } catch {sessionStorage.removeItem('vmViaje');return}
    if (t?.id!==usuario || !t.origin || !t.destination) {sessionStorage.removeItem('vmViaje');return}
    const timer=setTimeout(()=>abrirViaje(t),30)
    return ()=>clearTimeout(timer)
  },[abierto,chat,usuario])
  const [horarioSugerido, setHorarioSugerido] = useState(null)

  useEffect(() => {
    if (!activa?.horaTrafico || activa.plan?.fuente_ruta === 'mapbox') return
    const solicitud = new AbortController()
    sugerirHora(activa, horas.indexOf(activa.horaTrafico), solicitud.signal)
      .then(recomendacion => {
        if (!solicitud.signal.aborted) setHorarioSugerido({ ruta: activa, recomendacion })
      })
      .catch(() => {})
    return () => solicitud.abort()
  }, [activa])

  const recomendacion = horarioSugerido?.ruta === activa ? horarioSugerido?.recomendacion : null

  function enviar(evento) {
    evento.preventDefault()
    const mensaje = texto.trim()
    if (!mensaje || ocupado) return
    const nuevo = { role: 'user', content: mensaje }
    const historial = prepararHistorial(llegada ? [] : mensajes, nuevo, destinoRef.current, activa)
    const conversacion = [...(llegada ? [] : mensajes.slice(-8)), nuevo]
    if (llegada) setLlegada(null)
    const local = consultarRecorrido(mensaje, activa, destinoRef.current, recomendacion)
    setMensajes(local ? [...conversacion, { role: 'assistant', content: local }] : conversacion)
    setAviso('')
    setTexto('')
    if (local) return
    const opciones = lugaresDirectos(mensaje)
    const partidaManual = puntoElegido?.texto || ''
    const lugarExterno = opciones.length ? null : destinoDeLugar(mensaje)
    if (opciones.length || lugarExterno) {
      reiniciarRuta()
      alBuscarRuta()
      const objetivo = opciones.length === 1 ? nombreLugar(opciones[0]) : lugarExterno || mensaje
      setDestino(objetivo)
      if (puntoElegido) {
        setPuntoElegido(puntoElegido)
        setOrigen(partidaManual)
        candidatoRef.current = { punto: [puntoElegido.lng, puntoElegido.lat], nombre: partidaManual, gps: false }
      }
      setMensajes([nuevo, { role: 'assistant', content: opciones.length > 1 ? 'Elige una estación o lugar de la lista.' : objetivo }])
    }
    ejecutar(async signal => {
      if (opciones.length) {
        if (opciones.length === 1) await elegirDestino(opciones[0], signal)
        else setLugares(opciones)
        return
      }
      if (lugarExterno) {
        await buscarRecorrido(partidaManual, lugarExterno, signal)
        return
      }

      const respuesta = await fetch(`${api}/asistente/chat`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mensajes: historial }),
      })
      const datos = await respuesta.json().catch(() => null)
      signal.throwIfAborted()
      if (!respuesta.ok || !datos?.respuesta) {
        throw new Error(datos?.error || 'El chat todavía no está disponible en el servidor.')
      }
      const respuestaChat = { role: 'assistant', content: datos.respuesta }
      if (!datos.destino) {
        setMensajes([...conversacion, respuestaChat])
        return
      }
      reiniciarRuta()
      setMensajes([nuevo, respuestaChat])
      alBuscarRuta()
      if (!datos.origen) setPuntoElegido(puntoElegido)
      setOrigen(datos.origen || partidaManual)
      setDestino(datos.destino)
      await buscarRecorrido(datos.origen || partidaManual, datos.destino, signal)
    })
  }

  function cambiarHora(slot,nuevoDia=dia) {
    if(!activa) {setSlotTrafico(slot);setDia(nuevoDia);return}
    ejecutar(async signal=>{
      const nuevas=await calcularRutas(activa.origen,activa.destino,signal,slot,nuevoDia,!!alSimular)
      setSlotTrafico(slot)
      setDia(nuevoDia)
      signal.throwIfAborted()
      setIndice(0)
      setRutas(nuevas)
      const elegida = nuevas[0]
      const hora = elegida.fuente + ' · ' + elegida.horaTrafico
      setMensajes(actuales => [...actuales.slice(-8), {
        role: 'assistant', content: `${hora} · ${resumenRuta(elegida)}.`,
      }])
    })
  }

  function editarPunto(campo, valor) {
    if (ocupado || rutas.length || lugares.length || origenes.length || llegada) {
      limpiarRecorrido()
      alBuscarRuta()
      setOrigen(origen)
      setDestino(destino)
    }
    if (campo === setOrigen) {
      setMarcando(false)
      setPuntoElegido(null)
    } else {
      setPuntoElegido(puntoElegido)
    }
    campo(valor)
  }

  function iniciar(forzar = false, lectura = null) {
    ejecutar(async signal => {
      const posicion = lectura ?? await ubicacionActual()
      signal.throwIfAborted()
      if (posicion.coords.accuracy > 40) throw new Error('GPS impreciso. Puedes revisar la ruta o reintentar con el GPS del celular.')
      const punto = coordenadas(posicion)
      const partida = inicioRef.current
      const ahora = horaLima()
      if (forzar || dia!==diaLima() || ahora !== slotTrafico || mapaRef.current.distance([punto[1], punto[0]],
        [partida.punto[1], partida.punto[0]]) > 35) {
        const resultados = await calcularRutas(punto,destinoRef.current.geometry.coordinates,signal,ahora)
        setDia(diaLima())
        signal.throwIfAborted()
        setSlotTrafico(ahora)
        inicioRef.current = { punto, nombre: 'Tu ubicación', gps: true }
        setOrigen('')
        setRutas(resultados)
        setIndice(0)
        setMensajes(actuales => [...actuales.slice(-8), {
          role: 'assistant', content: `Ruta actualizada desde tu GPS a ${nombreLugar(destinoRef.current)} · ${resumenRuta(resultados[0])}.`,
        }])
      }
      signal.throwIfAborted()
      setGps(punto)
      setPaso(0)
      setLlegada(null)
      setDesvio(false)
      if (!forzar || comienzoRef.current === null) {
        comienzoRef.current = Date.now()
        viajeGps.current = {origen:{...inicioRef.current,punto},anterior:[punto[1],punto[0]],metros:0,instante:posicion.timestamp}
      }
      setNavegando(true)
      cerrar()
      window.location.hash = 'mapa'
    })
  }

  const pasos = activa?.legs.flatMap(tramo => tramo.steps)
  const proxima = pasos?.[Math.min(paso + 1, pasos.length - 1)]
  const guia = !abierto && (navegando || llegada || aviso) && (
    <section className="vm-rutas-guia" aria-label="Guía de navegación">
      <strong>{llegada ? 'Llegaste a tu destino' : desvio ? 'Estás fuera de la ruta' :
        navegando ? proxima?.maneuver?.instruction || 'Continúa por la ruta' : 'Navegación'}</strong>
      {navegando && <p>{pasos?.[paso]?.name || 'Ruta GPS'} · {horas[slotTrafico]} · {activa.fuente}</p>}
      {aviso && !abierto && <p role="alert">{aviso}</p>}
      {navegando && <div>
        {desvio && <button disabled={ocupado} onClick={() => iniciar(true)}>Recalcular desde aquí</button>}
        <button onClick={limpiarRecorrido}>Detener</button>
      </div>}
      {activa && navegando && <p>Ruta elegida · {resumenRuta(activa)}</p>}
      {llegada && <p>{llegada.destino} · {resumenRuta(llegada.ruta)} · {llegada.minutos} min desde que iniciaste</p>}
      {llegada && <button onClick={() => setLlegada(null)}>Cerrar</button>}
      {!navegando && aviso && <button onClick={() => setAviso('')}>Cerrar aviso</button>}
    </section>
  )
  return (
    <>
      {abierto && <PanelRutas enMapa={enMapa} key={chat ? 'chat' : 'manual'} chat={chat} cerrar={cerrar}>
        {chat && <div className="vm-rutas-historial" role="log" ref={historialRef}>
          {mensajes.map(({ role, content }, i) => <p key={i} className={role}>{content}</p>)}
        </div>}
        <label className="vm-rutas-hora">Día del recorrido
          <select value={dia} disabled={ocupado||navegando} onChange={e=>cambiarHora(slotTrafico,e.target.value)}>
            <option value="laboral">Laborable</option><option value="sabado">Sábado</option><option value="domingo">Domingo</option>
          </select>
        </label>
        <label className="vm-rutas-hora">
          Hora de salida (Lima)
          <select value={slotTrafico} disabled={ocupado || navegando}
            onChange={evento => cambiarHora(Number(evento.target.value))}>
            {horas.map((hora, i) => <option key={hora} value={i}>{hora}</option>)}
          </select>
        </label>
        {!alSimular && !navegando && <div className="vm-hora-actual">
          <button type="button" disabled={ocupado} onClick={() => cambiarHora(horaLima(), diaLima())}>Salir ahora</button>
          <small>Usa el tráfico disponible. Para otra hora verás estimaciones.</small>
        </div>}
        {chat && <form className="vm-rutas-form" onSubmit={enviar}>
          <input ref={campoRef} aria-label="Mensaje al asistente" placeholder="Escribe adónde quieres ir"
            maxLength={600} value={texto} onChange={evento => setTexto(evento.target.value)} />
          <button disabled={ocupado || !texto.trim()}>Enviar</button>
        </form>}
        {!chat && <form className="vm-rutas-manual" onSubmit={evento => {
            evento.preventDefault()
            limpiarRecorrido()
            alBuscarRuta()
            setOrigen(origen)
            setPuntoElegido(puntoElegido)
            setDestino(destino)
            ejecutar(async signal => buscarRecorrido(origen, destino.trim(), signal))
          }}>
            <label>Origen<input maxLength={180} placeholder="Tu ubicación GPS" value={origen} disabled={ubicando}
              onChange={evento => editarPunto(setOrigen, evento.target.value)} />
            </label>
            <div className="vm-ubicacion">
              <button type="button" disabled={ocupado || navegando || ubicando}
                onClick={() => { setMarcando(false); actualizarGps() }}>
                {ubicando ? 'Ubicando…' : 'Actualizar GPS'}
              </button>
              <button type="button" disabled={ocupado || navegando || ubicando} aria-pressed={eligiendo==='origen'}
                onClick={() => setMarcando(marcando==='origen' ? false : 'origen')}>
                {eligiendo==='origen' ? 'Cancelar' : 'Elegir en el mapa'}
              </button>
            </div>
            {eligiendo ? <small role="status">Toca el mapa para fijar el {eligiendo}.</small> :
              puntoElegido && <small role="status">
                {puntoElegido.precision === null ? 'Origen personalizado' :
                  'GPS · precisión de ' + Math.round(puntoElegido.precision) + ' m'}. Arrastra el punto para ajustarlo.
              </small>}
            <label>Destino<input required maxLength={180} placeholder="Dirección o latitud, longitud" value={destino}
              onChange={evento => editarPunto(setDestino, evento.target.value)} /></label>
            <div className="vm-ubicacion">
              <button type="button" disabled={ocupado || navegando || ubicando} aria-pressed={eligiendo==='destino'}
                onClick={()=>setMarcando(marcando==='destino' ? false : 'destino')}>
                {eligiendo==='destino'?'Cancelar':'Destino en el mapa'}
              </button>
              <button type="button" disabled={ocupado || navegando || ubicando || !origen.trim() || !destino.trim()}
                onClick={()=>{limpiarRecorrido();setOrigen(destino);setDestino(origen)}}>Intercambiar</button>
            </div>
            <button disabled={ocupado || ubicando || !!eligiendo || !destino.trim()}>Buscar destino</button>
        </form>}
        {!!origenes.length && <div className="vm-rutas-opciones"><strong>Elige tu origen</strong>
          {origenes.map(lugar => <button key={lugar.properties.mapbox_id || lugar.id}
            disabled={ocupado} onClick={() => ejecutar(signal => elegirOrigen(lugar, destino.trim(), signal))}>
            {nombreLugar(lugar)}
          </button>)}
        </div>}
        {!!lugares.length && <div className="vm-rutas-opciones"><strong>Elige tu destino</strong>
          {lugares.map(lugar => <button key={lugar.properties.mapbox_id || lugar.id}
            disabled={ocupado} onClick={() => ejecutar(signal => elegirDestino(lugar, signal))}>
            {nombreLugar(lugar)}
          </button>)}
        </div>}
        {!!rutas.length && <section ref={opcionesRef} className="vm-rutas-opciones" aria-label="Alternativas">
          <strong>{destino}</strong>
          <p className="vm-comparacion" role="status">
            {rutas.length>1 ? "La primera ruta tiene el menor tiempo estimado." : "Hay un recorrido disponible."}
            {activa.zonas?.length>0 && " Tráfico simulado en " + activa.zonas.slice(0,2).join(" y ") + (activa.zonas.length>2 ? " y otras vías." : ".")}
          </p>
          {rutas.map((ruta, i) => <button key={i} disabled={ocupado || navegando}
            aria-pressed={i === indice} onClick={() => setIndice(i)}>
            {i ? `Alternativa ${i}` : 'Ruta sugerida'} · {formatoKm.format(ruta.distance / 1000)} km · {duracionBreve(ruta.duracionEstimada)}
            {ruta.plan?.tramos_trafico?.length ? <small className="vm-ruta-dato">
              {ruta.fuente}{i > 0 && Math.round(ruta.duracionEstimada) > Math.round(rutas[0].duracionEstimada) &&
                ' · +' + duracionBreve(Math.round(ruta.duracionEstimada) - Math.round(rutas[0].duracionEstimada))}
            </small> : <small>{ruta.cobertura > 0
              ? ` · +${Math.round(ruta.demora / 60)} min estimados · Cobertura ${ruta.cobertura < 1 ? '<1' : Math.round(ruta.cobertura)} %`
              : ' · Sin cobertura horaria'}</small>}
          </button>)}
          <LeyendaRuta plan={activa.plan} />
          {!activa.plan?.tramos_trafico?.length && <small>{activa.fuente} · {activa.horaTrafico}. {rutas.length===1 && 'Solo hay una ruta disponible.'}</small>}
          {recomendacion && <p className="vm-rutas-recomendacion" role="status">
            Si puedes salir a las <strong>{recomendacion.hora}</strong>, esta ruta podría tomar
            unos <strong>{recomendacion.ahorro} min menos</strong> según los horarios de VesMove.
          </p>}
          {alSimular ? <button className="vm-rutas-primario" disabled={ocupado}
            onClick={() => alSimular(activa, 'Ruta a ' + destinoRef.current.properties.name, slotTrafico, rutas)}>
            Simular esta ruta
          </button> : <button className="vm-rutas-primario" disabled={ocupado || navegando} onClick={() => iniciar()}>
            <FaLocationArrow aria-hidden="true" /> Iniciar navegación
          </button>}
          <button disabled={ocupado} onClick={limpiarRecorrido}>Quitar ruta del mapa</button>
        </section>}
        {ocupado && <p role="status">Consultando…</p>}
        {aviso && <p role="alert">{aviso}</p>}
      </PanelRutas>}
      {guia && (enMapa ? guia : createPortal(guia, document.body))}
    </>
  )
}

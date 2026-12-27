import HorariosVia, { TraficoMapa } from "./HorariosVia";
import { cargarTrafico, horas, horaLima, claveVia } from "./trafico";
import { api, guardarViaje } from "./sesion";
import { calcularRutas, diaLima } from "./rutas";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import L from "leaflet";

const VELOCIDAD = 12;
const FASE = 6;
const DISTANCIA_PARADA = 5;
const ANCHO_VEHICULO = 24;
const ESPACIO_VISUAL = 76;

// Lee las líneas del GeoJSON.
function lineasDe({ geometry }) {
  if (geometry?.type === "LineString") return [geometry.coordinates];
  if (geometry?.type === "MultiLineString") return geometry.coordinates;
  return [];
}

function clavePunto([lng, lat]) {
  return `${lng},${lat}`;
}

// Une tramos que comparten un extremo, respetando el sentido único.
function prepararRecorridos(tramos) {
  const pendientes = tramos
    .flatMap((tramo) => {
      const sentido = String(tramo.properties?.oneway ?? "")
        .trim()
        .toLowerCase();
      const inverso = sentido === "-1" || sentido === "reverse";
      const fijo = inverso || ["yes", "true", "1"].includes(sentido);

      return lineasDe(tramo)
        .filter((linea) => linea.length >= 2)
        .map((linea) => ({
          puntos: inverso ? [...linea].reverse() : linea,
          fijo,
        }));
    })
    .sort((a, b) => Number(a.fijo) - Number(b.fijo));

  const recorridos = [];

  while (pendientes.length) {
    let { puntos } = pendientes.pop();

    for (let i = 0; i < pendientes.length; ) {
      const { puntos: linea, fijo } = pendientes[i];
      const inicio = clavePunto(puntos[0]);
      const fin = clavePunto(puntos.at(-1));
      const primero = clavePunto(linea[0]);
      const ultimo = clavePunto(linea.at(-1));

      if (fin === primero) {
        puntos = [...puntos, ...linea.slice(1)];
      } else if (!fijo && fin === ultimo) {
        puntos = [...puntos, ...linea.slice(0, -1).reverse()];
      } else if (inicio === ultimo) {
        puntos = [...linea.slice(0, -1), ...puntos];
      } else if (!fijo && inicio === primero) {
        puntos = [...linea.slice(1).reverse(), ...puntos];
      } else {
        i += 1;
        continue;
      }

      pendientes.splice(i, 1);
      i = 0;
    }

    const segmentos = [];
    let longitud = 0;

    for (let i = 1; i < puntos.length; i += 1) {
      const a = L.GeoJSON.coordsToLatLng(puntos[i - 1]);
      const b = L.GeoJSON.coordsToLatLng(puntos[i]);
      const metros = a.distanceTo(b);
      if (!metros) continue;

      segmentos.push({
        a,
        b,
        metros,
        desde: longitud,
        clave: clavePunto(puntos[i - 1]),
      });
      longitud += metros;
    }

    if (longitud) recorridos.push({ longitud, segmentos });
  }

  return recorridos;
}

// Convierte la distancia recorrida en una posición sobre la avenida.
function posicionEnVia(recorrido, metros) {
  const tramo =
    recorrido.segmentos.find(
      (segmento) => metros <= segmento.desde + segmento.metros,
    ) ?? recorrido.segmentos.at(-1);

  const t = (metros - tramo.desde) / tramo.metros;

  return L.latLng(
    tramo.a.lat + (tramo.b.lat - tramo.a.lat) * t,
    tramo.a.lng + (tramo.b.lng - tramo.a.lng) * t,
  );
}

// Ajusta el clic al punto más cercano de la vía.
function ubicarClic(mapa, latlng, recorridos) {
  const clic = mapa.latLngToLayerPoint(latlng);
  let mejor = null;

  for (const recorrido of recorridos) {
    for (const tramo of recorrido.segmentos) {
      const a = mapa.latLngToLayerPoint(tramo.a);
      const b = mapa.latLngToLayerPoint(tramo.b);
      const punto = L.LineUtil.closestPointOnSegment(clic, a, b);
      const distancia = clic.distanceTo(punto);

      if (distancia > 24 || (mejor && distancia >= mejor.distancia)) continue;

      const largo = a.distanceTo(b);
      const fraccion = largo ? a.distanceTo(punto) / largo : 0;
      mejor = {
        recorrido,
        distancia,
        metros: tramo.desde + fraccion * tramo.metros,
      };
    }
  }

  return mejor;
}

// Convierte el ancho del vehículo y su separación visual a metros.
function separacionEnMetros(mapa, posicion) {
  const punto = mapa.latLngToContainerPoint(posicion);
  const referencia = mapa.containerPointToLatLng(
    punto.add([ANCHO_VEHICULO + ESPACIO_VISUAL, 0]),
  );
  return mapa.distance(posicion, referencia);
}

// Busca cruces donde otra vía comparte un punto con la avenida.
function posicionesSemaforos(recorrido, via, capaVias) {
  const nombres = new Set(via.tramos.map((tramo) => tramo.properties?.name));
  const puntosDeCruce = new Set();

  for (const tramo of capaVias?.toGeoJSON(false).features ?? []) {
    if (nombres.has(tramo.properties?.name)) continue;

    for (const linea of lineasDe(tramo)) {
      for (const punto of linea) puntosDeCruce.add(clavePunto(punto));
    }
  }

  const cruces = recorrido.segmentos
    .filter(({ clave }) => puntosDeCruce.has(clave))
    .map(({ desde }) => desde);

  const cantidad = Math.min(
    8,
    Math.max(2, Math.ceil(recorrido.longitud / 180) - 1),
  );
  const paso = recorrido.longitud / (cantidad + 1);

  return Array.from({ length: cantidad }, (_, i) => {
    const objetivo = paso * (i + 1);
    const margen = Math.min(45, paso * 0.3);

    return (
      cruces.reduce((mejor, cruce) => {
        const distancia = Math.abs(cruce - objetivo);
        const esMasCercano =
          mejor === null || distancia < Math.abs(mejor - objetivo);
        return distancia <= margen && esMasCercano ? cruce : mejor;
      }, null) ?? objetivo
    );
  });
}

// Cada semáforo puede empezar en un punto distinto del ciclo.
function fase(tiempo, desfase, segundos = FASE) {
  const t = (tiempo + desfase) % (2 * segundos + 2);
  return t < segundos ? "roja" : t < 2 * segundos ? "verde" : "amarilla";
}

function iconoSemaforo(luz) {
  return L.divIcon({
    className: "vesmove-semaforo-icono",
    iconSize: [18, 40],
    iconAnchor: [9, 40],
    html: `<div class="vesmove-semaforo">
      <span class="luz roja${luz==="roja" ? " activa" : ""}"></span>
      <span class="luz amarilla${luz==="amarilla" ? " activa" : ""}"></span>
      <span class="luz verde${luz==="verde" ? " activa" : ""}"></span>
    </div>`,
  });
}

// Agrega un vehículo o semáforo a la capa de simulación.
function crearMarca(motor, { recorrido, metros }, esSemaforo, desfase = 0) {
  const luz = fase(motor.tiempo, desfase);
  const icono = esSemaforo
    ? iconoSemaforo(luz)
    : L.divIcon({
        className: "vesmove-carro-icono",
        iconSize: [24, 14],
        iconAnchor: [12, 7],
        html: '<span class="vesmove-carro" aria-hidden="true"></span>',
      });

  const marca = L.marker(posicionEnVia(recorrido, metros), {
    icon: icono,
    interactive: false,
    keyboard: false,
  }).addTo(motor.capa);

  const lista = esSemaforo ? motor.semaforos : motor.carros;
  lista.push({ recorrido, metros, marca, luz, desfase });
}

export default function SimulacionVia({ mapa, via, capaVias, onLimpiarVia, eligiendoRuta, alLlegar, cambiarRuta }) {
  const [slot, setSlot] = useState(via.slot ?? horaLima);
  const [dia, setDia] = useState(via.ruta?.dia ?? diaLima);
  const [faseSeg, setFaseSeg] = useState(FASE);
  const duracionFase = useEffectEvent(() => faseSeg);
  const [datos, setDatos] = useState(null);
  const [perfil, setPerfil] = useState(null);
  const [consultando, setConsultando] = useState(false);
  const solicitud = useRef(null);
  const pastor = claveVia(via.nombre).endsWith("pastor sevilla");
  const estimacion = via.ruta;
  const mejor = via.alternativas?.[0];
  const ahorro = mejor ? Math.round(estimacion.duracionEstimada-mejor.duracionEstimada) : 0;
  const clave = dia + "-" + slot;
  const actual = perfil?.clave === clave ? perfil : null;
  useEffect(() => () => solicitud.current?.abort(), []);
  useEffect(() => {
    if (via.ruta || pastor) return;
    let vigente = true;
    cargarTrafico().then(valor => { if (vigente) setDatos(valor); }).catch(() => {});
    return () => { vigente = false; };
  }, [via.ruta, pastor]);
  useEffect(() => {
    if (!pastor && !via.ruta) return;
    const abort = new AbortController();
    const hora = Math.floor(slot/2);
    const url = "/traffic-map?dia="+dia+"&hora="+hora+"&minuto="+(slot%2*30);
    api(url,null,abort.signal).then(({features}) => {
      const grupos = [[], [], [], []];
      let distancia = 0, tiempo = 0;
      for (const {geometry:g,properties:v} of features) {
        if (g.type !== "LineString") continue;
        const nivel = ({fluido:0,moderado:1,congestionado:2,severo:2})[v.estado] ?? 3;
        grupos[nivel].push(g.coordinates.map(([lon, lat]) => [lat,lon]));
        if (v.grupo === "pastor" && v.velocidad_kmh > 0) {
          const metros = v.tiempo_base_s * v.referencia_kmh / 3.6;
          distancia += metros;
          tiempo += metros * 3.6 / v.velocidad_kmh;
        }
      }
      if (!abort.signal.aborted) setPerfil({clave,grupos,media:tiempo ? distancia/tiempo : null});
    }).catch(() => { if(!abort.signal.aborted) setPerfil({clave,error:true}); });
    return () => abort.abort();
  }, [clave, dia, slot, pastor, via.ruta]);

  async function horario(nuevoDia,nuevoSlot) {
    if (!via.ruta) {
      setDia(nuevoDia);
      setSlot(nuevoSlot);
      api("/simulation/select",{activo:true,dia:nuevoDia,hora:Math.floor(nuevoSlot/2)})
        .catch(()=>setMensaje("No se pudo sincronizar el horario con tu cuenta."));
      return;
    }
    if (motorRef.current?.carros.length && !confirm("Recalcular la ruta reiniciará los vehículos. ¿Continuar?")) return;
    solicitud.current?.abort();
    const ctrl = new AbortController();
    solicitud.current=ctrl;
    setConsultando(true);
    try {
      const rutas=await calcularRutas(via.ruta.origen,via.ruta.destino,ctrl.signal,nuevoSlot,nuevoDia,true);
      if (!ctrl.signal.aborted) cambiarRuta(rutas[0],via.nombre,nuevoSlot,rutas);
    } catch (e) {
      if (!ctrl.signal.aborted) setMensaje(e.message);
    } finally { if (!ctrl.signal.aborted) setConsultando(false); }
  }
  const [manual, setManual] = useState(null);
  const [lectura, setLectura] = useState(0);
  const [ritmo, setRitmo] = useState(1);
  const [reloj, setReloj] = useState(0);
  const factor = useEffectEvent(() => ritmo);
  const mediaVia = useMemo(() => {
    const velocidades = datos?.get(claveVia(via.nombre))?.map(t=>t.velocidades?.[slot]).filter(v=>v>0);
    return velocidades?.length ? velocidades.length / velocidades.reduce((s,v)=>s+1/v,0) / 3.6 : null;
  },[datos,slot,via.nombre]);
  const velocidad = estimacion?.duracionEstimada > 0
    ? estimacion.distance / estimacion.duracionEstimada : actual?.media ?? mediaVia ?? VELOCIDAD;
  const objetivo = manual ?? velocidad * 3.6;
  const velocidadActual = useEffectEvent(() => objetivo / 3.6);
  const motorRef = useRef(null);
  const [modo, setModo] = useState(null);
  const [enMarcha, setEnMarcha] = useState(false);
  const [mensaje, setMensaje] = useState(
    "Coloca tus marcas o pulsa Iniciar demo.",
  );

  useEffect(() => {
    const motor = {
      recorridos: prepararRecorridos(via.tramos),
      capa: L.layerGroup().addTo(mapa),
      carros: [],
      semaforos: [],
      tiempo: 0,
    };

    motorRef.current = motor;

    return () => {
      motor.capa.remove();
      motorRef.current = null;
    };
  }, [mapa, via]);

  // Permite agregar vehículos y semáforos a mano.
  useEffect(() => {
    if (!modo || enMarcha || eligiendoRuta) return;

    function colocar(evento) {
      const motor = motorRef.current;
      if (!motor) return;

      const punto = ubicarClic(mapa, evento.latlng, motor.recorridos);

      if (!punto) {
        setMensaje("Haz clic más cerca de la línea naranja.");
        return;
      }

      const esSemaforo = modo === "semaforo";

      if (!esSemaforo) {
        const posicion = posicionEnVia(punto.recorrido, punto.metros);
        const separacion = separacionEnMetros(mapa, posicion);
        const ocupado = motor.carros.some(
          (carro) =>
            carro.recorrido === punto.recorrido &&
            Math.abs(carro.metros - punto.metros) < separacion,
        );

        if (ocupado || punto.metros >= punto.recorrido.longitud - 1) {
          setMensaje(
            "Coloca el vehículo más lejos de los demás y antes del final.",
          );
          return;
        }
      }

      crearMarca(motor, punto, esSemaforo);
      setModo(null);
      setMensaje(esSemaforo ? "Semáforo colocado." : "Vehículo colocado.");
    }

    mapa.on("click", colocar);
    return () => mapa.off("click", colocar);
  }, [mapa, modo, enMarcha, eligiendoRuta]);

  // Mueve los vehículos y respeta los semáforos de su propia calzada.
  useEffect(() => {
    if (!enMarcha || !motorRef.current) return;

    const motor = motorRef.current;
    let cuadro;
    let anterior;
    let ultimaLectura = -Infinity;

    function avanzar(ahora) {
      if (!motor.carros.length) return;

      const intervalo = anterior === undefined ? 0 : (ahora-anterior)/1000;
      anterior = ahora;
      // El tiempo de pestaña suspendida no se recupera de golpe.
      const total = intervalo > .5 ? 0 : intervalo * factor();
      const pasos = Math.max(1, Math.ceil(total / .05));
      const delta = total / pasos;
      const principal = motor.carros[0];
      const inicio = principal.metros;
      motor.registro ??= { principal, inicio, desde:motor.tiempo };
      const fila = [...motor.carros].sort((a,b)=>b.metros-a.metros);
      const separaciones = new Map(fila.map(c=>[c,separacionEnMetros(mapa,c.marca.getLatLng())]));
      const delanteros = new Map();
      for (let i=0; i<pasos; i++) {
        motor.tiempo += delta;

        for (const semaforo of motor.semaforos) {
          semaforo.luz = fase(motor.tiempo, semaforo.desfase, duracionFase());
        }
        delanteros.clear();
        const avance = velocidadActual() * delta;
        for (const carro of fila) {
          if (carro.metros >= carro.recorrido.longitud) continue;
          let destino = Math.min(
            carro.metros + avance,
            carro.recorrido.longitud,
          );

          for (const semaforo of motor.semaforos) {
            if (
              semaforo.luz !== "verde" &&
              semaforo.recorrido === carro.recorrido &&
              semaforo.metros >= carro.metros
            ) {
              destino = Math.min(destino, semaforo.metros - DISTANCIA_PARADA);
            }
          }

          const delantero = delanteros.get(carro.recorrido);

          if (delantero) {
            const separacion = separaciones.get(carro);
            destino = Math.min(destino, delantero.metros - separacion);
          }

          carro.metros = Math.max(carro.metros, destino);

          delanteros.set(carro.recorrido, carro);
        }

        if (motor.registro.principal.metros >= motor.registro.principal.recorrido.longitud)
          motor.registro.fin ??= motor.tiempo;
        if (fila.every(c=>c.metros>=c.recorrido.longitud)) break;
      }
      // Dibujar una sola vez por cuadro, incluso a ×100.
      for (const c of fila) c.marca.setLatLng(posicionEnVia(c.recorrido,c.metros));
      for (const s of motor.semaforos) if (s.visual !== s.luz) {
        s.visual=s.luz;
        s.marca.setIcon(iconoSemaforo(s.luz));
      }
      if (total > 0 && ahora - ultimaLectura >= 150) {
        setLectura(Math.round((principal.metros - inicio) * 3.6 / total));
        setReloj(motor.tiempo);
        ultimaLectura = ahora;
      }
      motor.carros = motor.carros.filter((carro) => {
        if (carro.metros < carro.recorrido.longitud) return true;
        carro.marca.removeFrom(motor.capa);
        return false;
      });

      if (motor.carros.length) {
        cuadro = requestAnimationFrame(avanzar);
      } else {
        setEnMarcha(false);
        const r = motor.registro;
        const recorrido = r.principal.recorrido;
        const punto = (metros, nombre) => {
          const pos = posicionEnVia(recorrido, metros);
          return {nombre:via.nombre+" · "+nombre, punto:[pos.lng,pos.lat]};
        };
        motor.registro = null;
        setMensaje("Llegaste a tu destino. Guardando…");
        guardarViaje("simulated", punto(r.inicio,"inicio"), punto(recorrido.longitud,"fin"),
          recorrido.longitud-r.inicio, r.fin-r.desde)
          .then(()=>{ if (motorRef.current===motor && !motor.carros.length) setMensaje("Llegaste a tu destino. Viaje guardado en Historial."); })
          .catch(()=>{ if (motorRef.current===motor && !motor.carros.length) setMensaje("Llegaste a tu destino. No se pudo guardar el viaje."); });
        setReloj(motor.tiempo);
        alLlegar(true);
      }
    }

    cuadro = requestAnimationFrame(avanzar);
    return () => cancelAnimationFrame(cuadro);
  }, [enMarcha, mapa, alLlegar, via.nombre]);

  // Borra las marcas de la simulación y reinicia el ciclo.
  function limpiarSimulacion() {
    const motor = motorRef.current;
    if (!motor) return;

    setEnMarcha(false);
    setModo(null);
    motor.capa.clearLayers();
    motor.carros = [];
    motor.semaforos = [];
    motor.registro = null;
    motor.tiempo = 0;
    setReloj(0);
    setMensaje("Simulación limpia. Puedes empezar de nuevo.");
  }

  // Reparte la demo por igual cuando detecta dos calzadas opuestas.
  function iniciarDemo() {
    const motor = motorRef.current;
    if (!motor || enMarcha) return;

    const recorridos = motor.recorridos
      .filter(({ longitud }) => longitud >= 60)
      .sort((a, b) => b.longitud - a.longitud);

    const ida = recorridos[0];

    if (!ida) {
      setMensaje("Elige una vía con un tramo conectado de al menos 60 metros.");
      return;
    }

    const inicioIda = ida.segmentos[0].a;
    const finIda = ida.segmentos.at(-1).b;

    const vuelta = recorridos.slice(1).find(({ segmentos }) => {
      const inicio = segmentos[0].a;
      const fin = segmentos.at(-1).b;
      const distanciaInicio = inicioIda.distanceTo(fin);
      const distanciaFinal = finIda.distanceTo(inicio);
      const mismoSentido =
        inicioIda.distanceTo(inicio) + finIda.distanceTo(fin);

      return (
        distanciaInicio <= 100 &&
        distanciaFinal <= 100 &&
        distanciaInicio + distanciaFinal < mismoSentido
      );
    });

    const calzadas = vuelta
      ? [
          { recorrido: ida, cantidad: 3 },
          { recorrido: vuelta, cantidad: 3 },
        ]
      : [{ recorrido: ida, cantidad: 5 }];

    // Valida la separación antes de reemplazar la simulación anterior.
    const planes = calzadas.map(({ recorrido, cantidad }) => {
      const luces = posicionesSemaforos(recorrido, via, capaVias);
      const inicio = 5;
      const fin = luces.at(-1) - DISTANCIA_PARADA - 4;
      const centro = posicionEnVia(recorrido, recorrido.longitud / 2);
      const separacion = separacionEnMetros(mapa, centro);

      return { recorrido, cantidad, luces, inicio, fin, separacion };
    });

    // Ajustar la vista sin reducir el espacio de seguridad entre vehículos.
    const escala = Math.max(...planes.map(({ inicio, fin, separacion, cantidad }) =>
      separacion * (cantidad - 1) / Math.max(1, fin - inicio)));
    if (escala > 1) {
      const zoom = Math.ceil(mapa.getScaleZoom(escala * 1.02));
      if (zoom > mapa.getMaxZoom()) {
        setMensaje("Elige una vía más larga para la demo o coloca un vehículo manualmente.");
        return;
      }
      mapa.setView(posicionEnVia(ida, ida.longitud / 2), zoom, { animate: false });
    }

    limpiarSimulacion();

    for (const { recorrido, cantidad, luces, inicio, fin } of planes) {
      luces.forEach((metros, i) => {
        crearMarca(motor, { recorrido, metros }, true, (i * 3) % (FASE * 2));
      });

      for (let i = 0; i < cantidad; i += 1) {
        const metros = inicio + ((fin - inicio) * i) / (cantidad - 1);
        crearMarca(motor, { recorrido, metros }, false);
      }
    }

    alLlegar(false);
    setLectura(0);
    setEnMarcha(true);
    setMensaje(
      vuelta
        ? "Demo iniciada con 3 vehículos en cada calzada."
        : "Demo iniciada con 5 vehículos en una calzada.",
    );
  }

  function elegirModo(tipo, texto) {
    alLlegar(false);
    setModo(tipo);
    setMensaje(texto);
  }

  function alternarMarcha() {
    if (enMarcha) {
      setEnMarcha(false);
      setReloj(motorRef.current.tiempo);
      setMensaje("Simulación pausada.");
      return;
    }

    if (via.ruta && motorRef.current && !motorRef.current.carros.length && motorRef.current.recorridos.length)
      crearMarca(motorRef.current, {recorrido:motorRef.current.recorridos[0], metros:0}, false);
    if (!motorRef.current?.carros.length) {
      setMensaje("Agrega un vehículo o pulsa Iniciar demo.");
      return;
    }

    setModo(null);
    alLlegar(false);
    setLectura(0);
    setEnMarcha(true);
    setMensaje("Simulación en marcha.");
  }

  return (
    <>
    {!via.ruta && !pastor && <HorariosVia mapa={mapa} nombre={via.nombre} slot={slot} setSlot={setSlot} abrirInicial />}
    {(via.ruta || pastor) && <section className="vesmove-horarios">
      <strong>Tránsito simulado · Pastor Sevilla y 300 m alrededor</strong>
      <label htmlFor="dia-sim">Día</label>
      <select id="dia-sim" disabled={consultando || enMarcha} value={dia} onChange={e=>horario(e.target.value,slot)}>
        <option value="laboral">Lunes a viernes</option><option value="sabado">Sábado</option><option value="domingo">Domingo</option>
      </select>
      <label htmlFor="hora-ruta">Hora simulada en Lima</label>
      <select id="hora-ruta" disabled={consultando || enMarcha} value={slot} onChange={e=>horario(dia,Number(e.target.value))}>
        {horas.map((hora, i) => <option key={hora} value={i}>{hora}</option>)}
      </select>
      <p role="status">{consultando ? "Recalculando ruta…" : !actual ? "Consultando horarios…" :
        actual.error ? "No se pudo cargar el mapa de tráfico. Se usa la velocidad base." :
        (estimacion ? Math.ceil(estimacion.duracionEstimada/60) + " min en esta ruta · " : "") +
        Math.round(velocidad * 3.6) + " km/h de promedio"}
      </p>
      <TraficoMapa mapa={mapa} grupos={actual?.grupos} />
      {ahorro>0 && <>
        <p>Otra ruta ahorraría {Math.floor(ahorro/60)} min {ahorro%60} s. Cambiar reinicia los vehículos y semáforos.</p>
        <button type="button" disabled={enMarcha}
          onClick={()=>cambiarRuta(mejor,via.nombre,slot,via.alternativas)}>
          {enMarcha ? "Pausa para cambiar de ruta" : "Usar la ruta más rápida"}
        </button>
      </>}
    </section>}
    <section className="vesmove-simulacion" aria-label="Simulación de tránsito">
      <h2>Simulación de tránsito</h2>
      <div className="vm-ritmo">
        <label htmlFor="ritmo">Reproducción</label>
        <select id="ritmo" value={ritmo} onChange={e=>setRitmo(Number(e.target.value))}>
          {[1,2,5,10,25,50,100].map(n=><option key={n} value={n}>×{n}</option>)}
        </select>
        <small>1 segundo real equivale a {ritmo} s de viaje. Los km/h se mantienen.</small>
        <span>Tiempo simulado <b>{Math.floor(reloj/60)} min {String(Math.floor(reloj%60)).padStart(2,"0")} s</b></span>
      </div>
      <div className="vm-velocidad">
        <div className="vm-lectura" style={{ "--avance": (enMarcha ? Math.min(100, lectura / 1.5) : 0) + "%" }}>
          <strong>{enMarcha ? lectura : 0}</strong>
          <span>km/h</span>
        </div>
        <div>
          <label htmlFor="velocidad-vehiculo">Velocidad objetivo</label>
          <b>{Math.round(objetivo)} km/h</b>
          <input id="velocidad-vehiculo" type="range" min="1" max="150"
            value={Math.min(150, Math.max(1, Math.round(objetivo)))}
            aria-valuetext={Math.round(objetivo) + " km/h"}
            onChange={evento => setManual(Number(evento.target.value))} />
          <label className="vm-automatico">
            <input type="checkbox" checked={manual === null}
              onChange={evento => setManual(evento.target.checked ? null : Math.round(objetivo))} />
            Automática
          </label>
        </div>
      </div>
      <label className="vm-fase">Verde y rojo · {faseSeg} s por luz
        <input aria-label="Duración de cada luz" type="range" min="3" max="60" value={faseSeg}
          onChange={e=>setFaseSeg(Number(e.target.value))} />
      </label>
      <button type="button" disabled={consultando || enMarcha || (pastor && !actual)} onClick={iniciarDemo}>
        Iniciar demo
      </button>{" "}
      <button
        type="button"
        disabled={enMarcha}
        onClick={() =>
          elegirModo(
            "semaforo",
            "Haz clic sobre la avenida para colocar el semáforo.",
          )
        }
      >
        Agregar semáforo
      </button>{" "}
      <button
        type="button"
        disabled={enMarcha}
        onClick={() =>
          elegirModo(
            "carro",
            "Haz clic sobre la avenida para colocar el vehículo.",
          )
        }
      >
        Agregar carrito
      </button>{" "}
      <button disabled={consultando || (!enMarcha && pastor && !actual)} className="vm-marcha" type="button" onClick={alternarMarcha}>
        {enMarcha ? "Pausar" : "Iniciar"}
      </button>{" "}
      <button
        type="button"
        onClick={() => {
          limpiarSimulacion();
          onLimpiarVia?.();
        }}
      >
        Limpiar simulación
      </button>
      <p role="status">{mensaje}</p>
    </section>
    </>
  );
}

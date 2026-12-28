import { FaArrowUp, FaLocationCrosshairs, FaMinus, FaPlus, FaRoute, FaSliders } from "react-icons/fa6";
import { buscarLugares, lugaresDirectos, nombreLugar, sugerirLugares, ubicacionActual } from "./rutas";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./App.css";
import AsistenteRutas from "./AsistenteRutas";
import SimulacionVia from "./SimulacionVia";

import { auth } from "./sesion";

// Ubicación inicial del mapa y nombres abreviados de búsqueda.
const centroVilla = [-12.213, -76.937];
const aliasDistritos = new Map([
  ["ves", "villa el salvador"],
  ["surco", "santiago de surco"],
  ["cercado", "lima"],
  ["cercado de lima", "lima"],
]);
// Permite buscar sin tildes y sin escribir «Av.» o «Calle».
function normalizar(texto) {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:av(?:enida)?\.?|calle|jiron|jr\.?)\s+/, "");
}
// La API entrega el catálogo y las geometrías solicitadas.
const apiMapa = "";

async function consultarMapa(ruta, signal) {

  const limite = AbortSignal.any && AbortSignal.timeout
    ? AbortSignal.any([signal, AbortSignal.timeout(45000)])
    : signal;
  const respuesta = await fetch(`${apiMapa}${ruta}`, { signal: limite });
  if (!respuesta.ok) throw new Error(`Error de la API del mapa: ${respuesta.status}.`);
  return respuesta.json();
}

export default function App({ vista, chatInicial, contacto }) {
  const simulador = vista === "simulador";
  const [destinoMapa, setDestinoMapa] = useState(null);
  const [externos, setExternos] = useState([]);
  const [estadoBusqueda, setEstadoBusqueda] = useState("");
  const [acciones, setAcciones] = useState(null);
  const [seccion, setSeccion] = useState(vista);
  const [panel, setPanel] = useState(() => {
    if (vista === "rutas") return "rutas";
    if (simulador) return sessionStorage.getItem("vmViaje") ? "rutas" : "herramientas";
    return chatInicial ? "chat" : null;
  });
  if (seccion !== vista) {
    setSeccion(vista);
    if (vista === "rutas") setPanel("rutas");
    else if (simulador) setPanel("herramientas");
    else setPanel(null);
  }
  const herramientasAbiertas = panel === "herramientas";

  function mostrarPanel(siguiente) {
    setPanel(siguiente);
    if (simulador) return;
    if (siguiente === "rutas") window.location.hash = "rutas";
    else if (vista === "rutas") window.location.hash = "mapa";
  }
  const [origenGps, setOrigenGps] = useState(null);
  const intentoGps = useRef(0);
  const reintentar = useRef(null);
  const reintentarVias = useRef(null);
  const [ubicando, setUbicando] = useState(false);
  const [avisoGps, setAvisoGps] = useState("");
  const [llegadaSimulada, setLlegadaSimulada] = useState(false);
  const [viaSimulacion, setViaSimulacion] = useState(null);
  const [viaPendiente, setViaPendiente] = useState(null);
  const [sesion, setSesion] = useState(null);

  useEffect(() => {
    ;
    const { data: { subscription } } = auth.onAuthStateChange(
      (evento, sesionActual) => {
        setSesion(sesionActual);
        if (evento === "SIGNED_OUT") limpiarViaSeleccionada();
      },
    );
    return () => subscription.unsubscribe();
  }, []);

  function abrirAccesoDesdeMapa() {
    const pantalla = document.getElementById("pantalla-acceso");
    if (!pantalla) return;

    pantalla.dispatchEvent(
      new CustomEvent("vesmove:abrir-acceso", { detail: "ingresar" }),
    );
    if (!pantalla.open) pantalla.showModal();
  }

  // Referencias al mapa, las vías azules y la vía seleccionada.
  const contenedor = useRef(null);
  const mapaRef = useRef(null);
  const viasRef = useRef(null);
  const resaltadoRef = useRef(null);
  const detalleRef = useRef(null);
  const vistaInicialRef = useRef(null);
  const vistaOcupada = useRef(false);

  // Datos y estado del buscador.
  const [distritos, setDistritos] = useState([]);
  const [vias, setVias] = useState([]);
  const [consulta, setConsulta] = useState("");
  const [mostrarSugerencias, setMostrarSugerencias] = useState(false);
  const [seleccion, setSeleccion] = useState("");
  const [listo, setListo] = useState(false);
  const [aviso, setAviso] = useState("");
  const [vistaGeneral, setVistaGeneral] = useState(true);
  const [avisoVias, setAvisoVias] = useState("");

  useEffect(() => {
    const solicitud = new AbortController();
    const superficie = contenedor.current;
    const mapa = L.map(superficie, {
      preferCanvas: true,
      zoomAnimation: false,
      zoomControl: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
    }).setView(centroVilla, 14);

    mapaRef.current = mapa;

    let temporizadorZoom;
    let desplazamientoZoom = 0;
    let puntoZoom;

    function ampliarConRueda(evento) {
      if (!evento.ctrlKey || !evento.deltaY) return;
      evento.preventDefault();

      desplazamientoZoom += evento.deltaY;
      puntoZoom = mapa.mouseEventToContainerPoint(evento);
      if (temporizadorZoom !== undefined) return;

      // Agrupa eventos de rueda y panel táctil antes de cambiar un nivel.
      temporizadorZoom = window.setTimeout(() => {
        const cambio = -Math.sign(desplazamientoZoom);
        desplazamientoZoom = 0;
        temporizadorZoom = undefined;
        const zoom = Math.max(mapa.getMinZoom(),
          Math.min(mapa.getMaxZoom(), mapa.getZoom() + cambio));
        if (zoom !== mapa.getZoom()) mapa.setZoomAround(puntoZoom, zoom);
      }, 70);
    }

    superficie.addEventListener("wheel", ampliarConRueda, { passive: false });

    // Recalcula el tamaño del mapa cuando se abre o cierra la lista en celular.
    const observador = new ResizeObserver(() => {
      mapa.invalidateSize({ pan: false });
    });
    observador.observe(superficie);

    // Fondo de OpenStreetMap, con zoom y desplazamiento de Leaflet.
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(mapa);
    // Guarda la red vial para ubicar semáforos durante la simulación.
    const capa = L.geoJSON(null);
    viasRef.current = capa;

    function actualizarVistaGeneral() {
      const vistaInicial = vistaInicialRef.current;
      if (!vistaInicial) return;
      setVistaGeneral(mapa.getZoom() === vistaInicial.zoom &&
        mapa.distance(mapa.getCenter(), vistaInicial.centro) < 60);
    }
    mapa.on("moveend", actualizarVistaGeneral);

    let solicitudVias;
    async function cargarViasVisibles() {
      solicitudVias?.abort();
      const consultaVias = new AbortController();
      solicitudVias = consultaVias;
      const parametros = new URLSearchParams({
        bbox: mapa.getBounds().toBBoxString(),
        zoom: String(mapa.getZoom()),
      });

      try {
        const datos = await consultarMapa(`/mapa/vias?${parametros}`, consultaVias.signal);
        if (consultaVias.signal.aborted) return;
        capa.clearLayers();
        capa.addData(datos);
        setAvisoVias("");
      } catch {
        if (!consultaVias.signal.aborted) {
          capa.clearLayers();
          setAvisoVias("No se pudieron cargar las vías visibles.");
        }
      }
    }

    async function iniciarDatos() {
      setAviso("");
      try {
        const catalogo = await consultarMapa("/mapa/catalogo", solicitud.signal);
        if (solicitud.signal.aborted) return;
        if (!Array.isArray(catalogo.distritos) || !Array.isArray(catalogo.vias) ||
            !L.latLngBounds(catalogo.bounds).isValid()) throw new Error("Catálogo incompleto");
        setDistritos(catalogo.distritos);
        setVias(catalogo.vias);
        const limites = L.latLngBounds(catalogo.bounds);
        const centro = limites.getCenter();
        const zoom = mapa.getBoundsZoom(limites, false, [40, 40]);
        vistaInicialRef.current = { zoom, centro };
        // Una respuesta tardía del catálogo no debe desplazar una ruta o un origen GPS.
        if (!vistaOcupada.current) mapa.setView(centro, zoom);
        actualizarVistaGeneral();
        mapa.on("moveend", cargarViasVisibles);
        setListo(true);
        cargarViasVisibles();
      } catch {
        if (!solicitud.signal.aborted) {
          setAviso("No se pudo conectar con la API del mapa. Vuelve a intentarlo.");
        }
      }
    }
    reintentar.current = iniciarDatos;
    reintentarVias.current = cargarViasVisibles;
    iniciarDatos();

    // Libera el mapa y cancela las lecturas si React desmonta la pantalla.
    return () => {
      intentoGps.current++;
      solicitud.abort();
      solicitudVias?.abort();
      detalleRef.current?.abort();
      observador.disconnect();
      superficie.removeEventListener("wheel", ampliarConRueda);
      window.clearTimeout(temporizadorZoom);
      mapa.off("moveend", cargarViasVisibles);
      mapa.off("moveend", actualizarVistaGeneral);
      mapa.remove();
      mapaRef.current = null;
      viasRef.current = null;
      resaltadoRef.current = null;
    };
  }, []);

  // Prepara las sugerencias mientras el usuario escribe.
  const texto = normalizar(consulta);
  const textoDistrito = distritos.find(d => d.alias?.includes(texto))?.clave ?? aliasDistritos.get(texto) ?? texto;
  const directos = lugaresDirectos(consulta);
  const lugares = directos.length ? directos : sugerirLugares(consulta);
  const resultados = externos.length ? externos : texto.length >= 2
      ? [
          ...lugares.map(resultadoLugar),
          ...distritos
            .filter(({ clave, alias }) => clave.includes(textoDistrito) || alias?.some(a => a.startsWith(texto)))
            .sort(
              (a, b) =>
                Number(b.clave === textoDistrito) -
                  Number(a.clave === textoDistrito) ||
                a.nombre.localeCompare(b.nombre, "es"),
            )
            .slice(0, 5),
          ...vias
            .filter(({ clave }) => clave.includes(texto))
            .sort(
              (a, b) =>
                Number(b.clave.startsWith(texto)) -
                  Number(a.clave.startsWith(texto)) ||
                a.nombre.localeCompare(b.nombre, "es"),
            )
            .slice(0, 5),
        ]
      : [];
  function resultadoLugar(lugar) {
    return { tipo: "lugar", clave: lugar.properties.mapbox_id || lugar.id, nombre: lugar.properties.name, lugar };
  }

  async function elegirResultado(resultado, { mostrarContorno = true } = {}) {
    const mapa = mapaRef.current;
    if (!mapa) return;

    cambiarBusqueda();
    if (resultado.tipo === "via" && simulador && !sesion) {
      setViaPendiente(resultado);
      setMostrarSugerencias(false);
      setSeleccion("");
      abrirAccesoDesdeMapa();
      return;
    }


    const solicitud = new AbortController();
    detalleRef.current = solicitud;
    setConsulta(mostrarContorno ? resultado.nombre : "");
    setMostrarSugerencias(false);
    setSeleccion("Cargando selección…");

    if (resultado.tipo === "lugar") {
      const [lon, lat] = resultado.lugar.geometry.coordinates;
      vistaOcupada.current = true;
      mapa.setView([lat, lon], 17);
      const etiqueta = document.createElement("span");
      etiqueta.textContent = resultado.nombre;
      resaltadoRef.current = L.circleMarker([lat, lon], {
        color: "#fff", weight: 3, radius: 9, fillColor: "#00797b", fillOpacity: 1,
      }).addTo(mapa).bindTooltip(etiqueta, { permanent: true, direction: "top", offset: [0, -10] });
      setSeleccion(nombreLugar(resultado.lugar));
      setDestinoMapa(resultado.lugar);
      return;
    }

    const grupo = resultado.tipo === "via" ? "vias" : "distritos";
    const id = encodeURIComponent(resultado.codigo ?? resultado.clave);
    try {
      resultado = await consultarMapa(`/mapa/${grupo}/${id}`, solicitud.signal);
    } catch {
      if (!solicitud.signal.aborted) setSeleccion("No se pudo cargar la selección.");
      return;
    }
    if (solicitud.signal.aborted) return;


    if (resultado.tipo === "distrito") {
      if (!resultado.limite?.geometry) {
        setSeleccion(`${resultado.nombre} · Contorno no disponible`);
        return;
      }
      const contorno = L.geoJSON(resultado.limite, {
        interactive: false,
        style: {
          color: "#2563eb",
          weight: 4,
          opacity: 1,
          fill: false,
        },
      });
      // Usa los límites del distrito para encuadrarlo en el mapa.
      const limites = contorno.getBounds();
      if (!limites.isValid()) {
        setSeleccion(`No se pudo encuadrar ${resultado.nombre}.`);
        return;
      }
      // El botón Volver a Villa El Salvador puede omitir el borde.
      if (mostrarContorno) {
        resaltadoRef.current = contorno.addTo(mapa);
      }
      mapa.fitBounds(limites, { padding: [32, 32], maxZoom: 16 });
      setSeleccion(`${resultado.nombre} · Distrito de Lima. La ruta usa un punto de referencia.`);
      if (Number.isFinite(resultado.lon) && Number.isFinite(resultado.lat)) {
        setDestinoMapa({
          id: "distrito-" + resultado.codigo,
          geometry: {type: "Point", coordinates: [resultado.lon, resultado.lat]},
          properties: {name: resultado.nombre, place_formatted: "Distrito de Lima · punto de referencia"},
        });
      }
      return;
    }

    // Resalta en naranja la vía elegida.
    const capa = L.geoJSON(resultado.tramos, {
      style: { color: "#ea580c", weight: 6 },
    });
    const limites = capa.getBounds();
    if (!limites.isValid()) {
      setViaSimulacion(null);
      setSeleccion(`No se pudo ubicar ${resultado.nombre} en el mapa.`);
      return;
    }
    resaltadoRef.current = capa.addTo(mapa);
    setViaSimulacion(resultado);
    mapa.fitBounds(limites, { padding: [32, 32], maxZoom: 17 });
    setSeleccion(`${resultado.nombre} · Vía de Villa El Salvador`);
  }

  // El botón Buscar abre las opciones o selecciona la única coincidencia.
  async function buscar(evento) {
    evento.preventDefault();
    if (destinoMapa) {
      elegirResultado(resultadoLugar(destinoMapa));
      return;
    }
    const exacto = resultados.find(({ nombre, tipo }) =>
      normalizar(nombre) === (tipo === "distrito" ? textoDistrito : texto));
    if (directos.length === 1) {
      elegirResultado(resultadoLugar(directos[0]));
      return;
    }
    if (exacto || (resultados.length === 1 && !resultados[0].lugar)) {
      elegirResultado(exacto ?? resultados[0]);
      return;
    }
    setMostrarSugerencias(true);
    if (directos.length || externos.length || texto.length < 2) return;
    const locales = resultados.filter(resultado => resultado.tipo !== "lugar");
    if (locales.length) return;
    detalleRef.current?.abort();
    const solicitud = new AbortController();
    detalleRef.current = solicitud;
    setEstadoBusqueda("Buscando en Lima…");
    try {
      const opciones = await buscarLugares(consulta.trim(), null, solicitud.signal);
      if (solicitud.signal.aborted) return;
      const encontrados = opciones.map(resultadoLugar);
      setEstadoBusqueda(encontrados.length ? "" : "Sin coincidencias. Prueba con el distrito.");
      if (encontrados.length === 1 && !resultados.length) elegirResultado(encontrados[0]);
      else setExternos([...resultados, ...encontrados]);
    } catch (error) {
      if (!solicitud.signal.aborted) setEstadoBusqueda(error.message);
    }
  }

  // Descarta consultas pendientes antes de cambiar la selección del mapa.
  function cambiarBusqueda() {
    vistaOcupada.current = false;
    window.dispatchEvent(new Event("vesmove:seleccion-mapa"));
    limpiarViaSeleccionada();
  }
  function volverAVilla() {
    cambiarBusqueda();
    const vista = vistaInicialRef.current;
    mapaRef.current?.setView(vista?.centro ?? centroVilla, vista?.zoom ?? 14);
    setSeleccion("Villa El Salvador · Vista general");
  }
  function prepararRuta() {
    vistaOcupada.current = true;
    limpiarViaSeleccionada();
  }
  function limpiarViaSeleccionada() {
    intentoGps.current++;
    setUbicando(false);
    setOrigenGps(null);
    setAvisoGps("");
    detalleRef.current?.abort();
    resaltadoRef.current?.remove();
    resaltadoRef.current = null;

    setLlegadaSimulada(false);
    setViaSimulacion(null);
    setViaPendiente(null);
    setEstadoBusqueda("");
    setExternos([]);
    setDestinoMapa(null);
    setConsulta("");
    setSeleccion("");
    setMostrarSugerencias(false);
  }
  const pastor = vias.find(via => normalizar(via.nombre) === "mariano pastor sevilla");

  function simularRuta(ruta, nombre, slot, alternativas) {
    cambiarBusqueda();
    const tramos = [{ type: "Feature", properties: { name: nombre }, geometry: ruta.geometry }];
    const capa = L.geoJSON(tramos, { style: { color: "#ea580c", weight: 6 } });
    resaltadoRef.current = capa.addTo(mapaRef.current);
    mapaRef.current.fitBounds(capa.getBounds(), { padding: [28, 28], maxZoom: 17 });
    setViaSimulacion({ clave: "ruta", nombre, tramos, ruta, slot, alternativas });
    setSeleccion(nombre);
    mostrarPanel("herramientas");
  }

  useEffect(() => {
    if (sesion || !origenGps || !mapaRef.current) return;
    const marcador = L.circleMarker([origenGps.lat, origenGps.lng], {
      radius: 8, color: "#fff", fillColor: "#058cff", fillOpacity: 1, weight: 3,
    }).bindTooltip("Origen GPS").addTo(mapaRef.current);
    return () => marcador.remove();
  }, [origenGps, sesion]);

  function orientarAlNorte() {
    const vista = vistaInicialRef.current;
    mapaRef.current?.setView(vista?.centro ?? centroVilla, vista?.zoom ?? 14);
  }

  async function usarUbicacion() {
    if (ubicando || !mapaRef.current) return;
    const intento = ++intentoGps.current;
    setUbicando(true);
    setAvisoGps("");
    try {
      const { coords } = await ubicacionActual();
      if (intento !== intentoGps.current) return;
      vistaOcupada.current = true;
      const punto = { lat: coords.latitude, lng: coords.longitude, precision: coords.accuracy };
      mapaRef.current?.setView([punto.lat, punto.lng], 16);
      setOrigenGps(punto);
      if (panel !== "rutas") mostrarPanel("rutas");
    } catch (error) {
      if (intento === intentoGps.current) setAvisoGps(error.message);
    } finally {
      if (intento === intentoGps.current) setUbicando(false);
    }
  }

  // Distribuye el buscador y el mapa en la pantalla.
  return (
    <main className="vesmove">
      <div className="vesmove-barra-mapa">
        <button type="button" className="vesmove-herramientas-boton" aria-controls="vesmove-panel-herramientas"
          aria-expanded={herramientasAbiertas} aria-label="Herramientas del mapa"
          onClick={() => mostrarPanel(herramientasAbiertas ? null : "herramientas")}>
          <FaSliders aria-hidden="true" /> <span>Herramientas<span className="vesmove-herramientas-completo"> del mapa</span></span>
        </button>
        <button type="button" className="vesmove-herramientas-boton" id="vesmove-boton-rutas"
          aria-expanded={panel === "rutas"} aria-controls="vesmove-rutas-manuales"
          onClick={() => mostrarPanel(panel === "rutas" ? null : "rutas")}>
          <FaRoute aria-hidden="true" /> Rutas
        </button>
        <div className="vm-acciones-mapa" ref={setAcciones}>{contacto}</div>
      </div>
      <aside id="vesmove-panel-herramientas" className="vesmove-panel" hidden={!herramientasAbiertas}
        tabIndex={0} aria-label="Buscador del mapa">
          {/* Encabezado y campo de búsqueda. */}
          <header className="vesmove-header">
            <h1>{simulador ? "Simulador" : "Navegador"}</h1>
            <p>{simulador ? "Elige una vía y pulsa Iniciar demo. Para ir de un lugar a otro, abre Rutas." : "Busca un lugar o abre Rutas para comparar tiempos de viaje."}</p>
          </header>
          <form className="vesmove-form" onSubmit={buscar}>
            <label htmlFor="busqueda">Lugar, estación, distrito o vía</label>
            <div className="vesmove-search">
              <input
                id="busqueda"
                type="search"
                autoComplete="off"
                value={consulta}
                onChange={(evento) => {
                  cambiarBusqueda();
                  setConsulta(evento.target.value);
                  setMostrarSugerencias(true);
                  setSeleccion("");
                }}
                placeholder={simulador ? "Ej. Pastor Sevilla" : "Ej. Estación San Juan"}
              />
              <button type="submit">
                Buscar
              </button>
            </div>
          </form>

          {/* Centra Leaflet en Villa El Salvador. */}
          {(!vistaGeneral || viaSimulacion || origenGps || destinoMapa) && <button
            className="vesmove-home"
            type="button"
            onClick={volverAVilla}
          >
            Volver a Villa El Salvador
          </button>}

          {/* Avisos de carga y resultados del buscador. */}
          {(aviso || avisoVias) && (
            <p className="vesmove-aviso" role="alert">
              {aviso || avisoVias}
              <button type="button" onClick={() => aviso ? reintentar.current?.() : reintentarVias.current?.()}>
                Reintentar
              </button>
            </p>
          )}
          <p className="vesmove-status" role="status">
            {!listo && !aviso && "Cargando distritos y vías…"}
            {!mostrarSugerencias && seleccion}
            {mostrarSugerencias &&
              texto.length < 2 &&
              "Escribe al menos dos letras."}
            {mostrarSugerencias &&
              texto.length >= 2 &&
              (resultados.length
                ? "Elige una sugerencia."
                : estadoBusqueda || "Pulsa Buscar para consultar otros lugares.")}
          </p>
          {mostrarSugerencias && resultados.length > 0 && (
            <ul
              className="vesmove-results"
              aria-label="Sugerencias de búsqueda"
            >
              {resultados.map((resultado) => (
                <li
                  key={`${resultado.tipo}-${resultado.codigo ?? resultado.clave}`}
                >
                  <button
                    type="button"
                    onClick={() => elegirResultado(resultado)}
                  >
                    <strong>{resultado.nombre}</strong>
                    <span>
                      {resultado.lugar ? resultado.lugar.properties.place_formatted || "Lugar" : resultado.tipo === "distrito"
                        ? "Distrito"
                        : "Vía de Villa El Salvador"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {viaPendiente && (
            <div className="vesmove-aviso-acceso">
              <p role="status">
                {sesion ? viaPendiente.nombre : "Inicia sesión para ver esta vía en el mapa."}
              </p>
              <button type="button" onClick={() => {
                if (sesion) elegirResultado(viaPendiente);
                else abrirAccesoDesdeMapa();
              }}>
                {sesion ? "Ver vía en el mapa" : "Iniciar sesión"}
              </button>
            </div>
          )}

          {destinoMapa && <button type="button" className="vesmove-home"
            onClick={() => mostrarPanel("rutas")}>Cómo llegar</button>}
          {simulador && pastor && !viaSimulacion && !consulta && !viaPendiente &&
            <button type="button" className="vesmove-home" onClick={() => elegirResultado(pastor)}>
              Usar Av. Pastor Sevilla
            </button>}
          {simulador && viaSimulacion && (
            <SimulacionVia
              key={`simulacion-${viaSimulacion.clave}-${viaSimulacion.slot}-${viaSimulacion.ruta?.dia}-${viaSimulacion.alternativas?.findIndex(r=>r.geometry===viaSimulacion.ruta.geometry)}`}
              cambiarRuta={simularRuta}
              mapa={mapaRef.current}
              via={viaSimulacion}
              eligiendoRuta={panel === "rutas"}
              alLlegar={setLlegadaSimulada}
              capaVias={viasRef.current}
              onLimpiarVia={limpiarViaSeleccionada}
            />
          )}
      </aside>

      {/* Leaflet dibuja el mapa desde el inicio. */}
      <section className="vesmove-map" aria-label="Mapa interactivo">
        <div className="vesmove-controles-mapa" role="group" aria-label="Controles del mapa">
          <button type="button" className="vesmove-control-norte" onClick={orientarAlNorte}
            title="Volver a la vista general · norte arriba" aria-label="Volver a la vista general, norte arriba">
            N <FaArrowUp aria-hidden="true" />
          </button>
          <button type="button" onClick={() => mapaRef.current?.zoomIn()} title="Acercar" aria-label="Acercar el mapa">
            <FaPlus aria-hidden="true" />
          </button>
          <button type="button" onClick={() => mapaRef.current?.zoomOut()} title="Alejar" aria-label="Alejar el mapa">
            <FaMinus aria-hidden="true" />
          </button>
          {!simulador && <button type="button" onClick={usarUbicacion} disabled={ubicando}
            title="Usar mi ubicación como origen" aria-label="Usar mi ubicación como origen" aria-busy={ubicando}>
            <FaLocationCrosshairs aria-hidden="true" />
          </button>}
        </div>
        {llegadaSimulada && <div className="vm-llegada" role="status">
          Llegaste a tu destino
          <button type="button" aria-label="Cerrar llegada" onClick={() => setLlegadaSimulada(false)}>×</button>
        </div>}
        {avisoGps && <p className="vesmove-control-aviso" role="alert">{avisoGps}</p>}
        <div ref={contenedor} className="vesmove-map-canvas" />
      </section>
      <AsistenteRutas destinoMapa={destinoMapa} alSimular={simulador ? simularRuta : null}
        acciones={vista === "inicio" ? null : acciones} mapaRef={mapaRef} sesion={sesion}
        actualizarGps={usarUbicacion} ubicando={ubicando}
        abrirAcceso={abrirAccesoDesdeMapa} alBuscarRuta={prepararRuta} panel={panel} mostrarPanel={mostrarPanel} origenGps={origenGps} />
    </main>
  );
}

import { cloneElement, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { auth } from "./sesion";
import GloboMundo from "./GloboMundo.jsx";
import PantallaAcceso from "./PantallaAcceso.jsx";
import {
  FaChartSimple,
  FaRobot,
  FaExpand,
  FaXmark,
  FaFacebookF,
  FaMap,
  FaLocationDot,
  FaRoute,
  FaInstagram,
  FaTiktok,
  FaWhatsapp,
} from "react-icons/fa6";
import "./AsistenteRutas.css";
import "./Portada.css";
import "./VesMoveDashboard.css";
import Cuenta from "./Cuenta";

const redes = [
  { nombre: "Facebook", Icono: FaFacebookF, clase: "facebook", url: import.meta.env.VITE_FACEBOOK_URL?.trim() || "https://www.facebook.com/" },
  { nombre: "Instagram", Icono: FaInstagram, clase: "instagram", url: import.meta.env.VITE_INSTAGRAM_URL?.trim() || "https://www.instagram.com/" },
  { nombre: "TikTok", Icono: FaTiktok, clase: "tiktok", url: import.meta.env.VITE_TIKTOK_URL?.trim() || "https://www.tiktok.com/" },
];

function FotoProyecto({ imagen, alt, children }) {
  const visor = useRef(null);
  return (
    <figure>
      <button type="button" className="vm-foto" onClick={() => visor.current.showModal()}
        aria-label={`Ampliar imagen de ${alt}`}>
        <img src={imagen} alt={alt} loading="lazy" decoding="async" />
        <FaExpand aria-hidden="true" />
      </button>
      <figcaption>{children}</figcaption>
      <dialog ref={visor} className="vm-visor" aria-label={alt}
        onClick={evento => { if (evento.target === evento.currentTarget) visor.current.close(); }}>
        <button type="button" onClick={() => visor.current.close()} aria-label="Cerrar imagen">
          <FaXmark aria-hidden="true" />
        </button>
        <img src={imagen} alt={alt} loading="lazy" />
      </dialog>
    </figure>
  );
}

const whatsapp = (import.meta.env.VITE_WHATSAPP_NUMERO || "").replace(
  /\D/g,
  "",
);

function leerVista() {
  const hash = window.location.hash.slice(1);
  if (!hash) return "inicio";
  if (hash === "trafico") return "simulador";
  return ["mapa", "rutas", "simulador","perfil","historial","android"].includes(hash) ? hash : "inicio";
}

export default function Portada({ children }) {
  const [vista, setVista] = useState(leerVista);
  const [seccion, setSeccion] = useState(() => window.location.hash === "#proyecto" ? "proyecto" : "inicio");
  const enMapa = vista !== "inicio";
  const [mapaSolicitado, setMapaSolicitado] = useState(enMapa);
  const [chatInicial, setChatInicial] = useState(false);

  useEffect(() => {
    function actualizar() {
      const siguiente = leerVista();
      if (siguiente !== "inicio") {
        setMapaSolicitado(true);
        setChatInicial(false);
      }
      setVista(siguiente);
      setSeccion(window.location.hash === "#proyecto" ? "proyecto" : "inicio");
    }
    window.addEventListener("hashchange", actualizar);
    return () => window.removeEventListener("hashchange", actualizar);
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (enMapa) window.scrollTo(0, 0);
      else if (window.location.hash === "#proyecto") document.getElementById("proyecto")?.scrollIntoView();
    });
    return () => cancelAnimationFrame(frame);
  }, [enMapa]);
  const [sesion, setSesion] = useState(null);
  const [cerrando, setCerrando] = useState(false);
  const [avisoSalida, setAvisoSalida] = useState("");

  useEffect(() => {
    const { data: { subscription } } = auth.onAuthStateChange(
      (_evento, sesionActual) => setSesion(sesionActual),
    );
    return () => subscription.unsubscribe();
  }, []);

  async function cerrarSesion(evento) {
    if (!sesion || cerrando) return;
    const menu = evento.currentTarget.closest("details");
    setCerrando(true);
    setAvisoSalida("");
    try {
      const { error } = await auth.signOut({ scope: "local" });
      if (error) throw error;
      abrirAcceso(menu, "salida");
    } catch {
      setAvisoSalida("No se pudo cerrar la sesión. Inténtalo de nuevo.");
    } finally {
      setCerrando(false);
    }
  }

  function abrirAcceso(menu, modo) {
    if (menu) menu.open = false;

    const pantalla = document.getElementById("pantalla-acceso");
    if (!pantalla) return;

    pantalla.dispatchEvent(
      new CustomEvent("vesmove:abrir-acceso", { detail: modo }),
    );
    if (!pantalla.open) pantalla.showModal();
  }

  const contacto = whatsapp && (
        <a
          className="vesmove-whatsapp"
          href={`https://wa.me/${whatsapp}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Contactar a VesMove por WhatsApp"
          title="Escríbenos por WhatsApp"
        >
          <FaWhatsapp aria-hidden="true" />
        </a>
  );

  return (
    <div className="vesmove-sitio">
      <header className="vesmove-barra">
        <a className="vesmove-marca" href="#inicio">
          <span className="vesmove-marca-icono" aria-hidden="true" />
          VES<span>Move</span>
        </a>

        <nav className="vesmove-nav" aria-label="Navegación principal">
          <div className="vesmove-nav-escritorio">
            <a href="#inicio" aria-current={!enMapa && seccion === "inicio" ? "page" : undefined}>Inicio</a>
            <a href="#mapa" aria-current={enMapa && vista !== "simulador" ? "page" : undefined}>Navegador</a>
            <a href="#simulador" aria-current={vista === "simulador" ? "page" : undefined}>Simulador</a>
            <a href="#proyecto" aria-current={!enMapa && seccion === "proyecto" ? "page" : undefined}>Sobre nosotros</a>
          </div>

          <details className="vesmove-menu">
            <summary aria-label="Abrir menú de navegación y acceso">
              <span aria-hidden="true">☰</span> <span className="vm-menu-texto">Acceso</span><span className="vm-menu-corto">Menú</span>
            </summary>

            <div className="vesmove-menu-panel">
              <div className="vesmove-menu-movil" onClick={evento => {
                if (evento.target.closest("a")) evento.currentTarget.closest("details").open = false;
              }}>
                <a href="#inicio">Inicio</a>
                <a href="#mapa">Navegador</a>
                <a href="#simulador">Simulador</a>
                <a href="#proyecto">Sobre nosotros</a>
              </div>

              <div className="vesmove-menu-acceso">
                {sesion ? (
                  <> <a href="#perfil" onClick={e=>e.currentTarget.closest("details").open=false}>Mi perfil</a><a href="#historial" onClick={e=>e.currentTarget.closest("details").open=false}>Historial</a><button type="button" onClick={cerrarSesion} disabled={cerrando}>
                    {cerrando ? "Cerrando sesión…" : "Cerrar sesión"}
                  </button></>
                ) : (
                  <>
                    <button type="button" onClick={evento => abrirAcceso(evento.currentTarget.closest("details"), "ingresar")}>
                      Iniciar sesión
                    </button>
                    <button type="button" onClick={evento => abrirAcceso(evento.currentTarget.closest("details"), "registro")}>
                      Crear cuenta
                    </button>
                  </>
                )}
                {avisoSalida && <p role="alert">{avisoSalida}</p>}
              </div>
            </div>
          </details>
        </nav>
      </header>

      {!enMapa && <section id="inicio" className="vesmove-portada">
        <div className="vesmove-intro">
          <span className="vesmove-localidad"><FaLocationDot aria-hidden="true" /> Lima, Perú</span>
          <h1>Muévete por <span>Villa El Salvador</span></h1>
          <p>Compara cuánto tardarías en llegar según la hora de salida o prueba el tráfico simulado en Pastor Sevilla.</p>

          <div className="vm-inicio-acciones">
          <a className="vesmove-abrir" href="#mapa">
            Abrir mapa <span aria-hidden="true">→</span>
          </a>
          <a className="vm-probar" href="#simulador"><FaChartSimple aria-hidden="true"/> Probar simulador</a>
          </div>
        </div>

        <GloboMundo enlaceMapa />
      </section>}

      <PantallaAcceso />
      <Cuenta vista={vista} sesion={sesion} acceso={() => abrirAcceso(null,"ingresar")} />
      {!mapaSolicitado && createPortal(
        <button type="button" className="vm-rutas-lanzador" aria-label="Abrir asistente de rutas"
          onClick={() => { setChatInicial(true); setMapaSolicitado(true); }}>
          <FaRobot aria-hidden="true" />
        </button>, document.body
      )}

      <section
        id="mapa"
        className={`vesmove-mapa-seccion${enMapa ? "" : " vesmove-mapa-fuera"}`}
        inert={!enMapa}
        aria-label="Mapa interactivo"
      >
        {mapaSolicitado && (
          <Suspense fallback={<p role="status">Cargando mapa…</p>}>
            {cloneElement(children, { key: (sesion?.user.id || "guest") + (vista === "simulador" ? "simulador" : "navegador"), vista, chatInicial, contacto })}
          </Suspense>
        )}
      </section>

      {!enMapa && <section id="proyecto" className="vesmove-proyecto">
        <header>
          <h2>Sobre nosotros</h2>
          <p>
            VesMove nació como un proyecto académico para explorar cómo se mueve
            el tránsito en Villa El Salvador. El primer prototipo representaba
            la red vial con datos GeoJSON. Hoy puedes abrir el mapa en el
            navegador, consultar los horarios de congestión y probar escenarios con vehículos y semáforos.
          </p>
        </header>

        <section className="vesmove-proyecto-bloque">
          <div>
            <h3>El corredor Mariano Pastor Sevilla</h3>
            <p>
              Elegimos Pastor Sevilla como caso de estudio para mostrar qué ocurre
              cuando varios vehículos llegan a un cruce y deben esperar su turno.
              En el mapa puedes ubicar la avenida y seguir la simulación sobre sus
              vías.
            </p>
          </div>
          <FotoProyecto imagen="/pastor-sevilla-prototipo.png" alt="Mapa vial en el simulador de escritorio de VesMove">
            Vista del prototipo de escritorio de VesMove.
          </FotoProyecto>
        </section>

        <section className="vesmove-proyecto-bloque">
          <div>
            <h3>¿Cómo se forma la congestión?</h3>
            <p>
              Cuando el semáforo cambia a rojo, los vehículos se acumulan. Al
              cambiar a verde, la fila avanza. Si durante cada ciclo llegan más
              vehículos de los que logran pasar, la fila crece.
            </p>
            <ul>
              <li>
                Muchos viajes a la misma hora aumentan la demanda en el cruce.
              </li>
              <li>
                Una fase verde corta puede dejar vehículos esperando otro ciclo.
              </li>
              <li>
                Las paradas en el carril y los estrechamientos pueden reducir el
                paso.
              </li>
            </ul>
          </div>
          <FotoProyecto imagen="/cruce-semaforo.webp" alt="Vista nocturna del tránsito en el cruce de las avenidas Mariano Pastor Sevilla y César Vallejo">
            Tránsito nocturno en Mariano Pastor Sevilla (Ruta C), cerca del cruce con la avenida César Vallejo.
          </FotoProyecto>
        </section>

        <section className="vesmove-proyecto-bloque">
          <div>
            <h3>Compara dos recorridos por Villa El Salvador</h3>
            <p>Busca un mismo destino desde tu ubicación y compara las alternativas disponibles por distancia y tiempo estimado. En el mapa puedes seleccionar cada recorrido y ver cómo cambia el trazado al usar otra vía.</p>
          </div>
          <FotoProyecto imagen="/portada-vesmove.webp" alt="Vista aérea de Villa El Salvador con el corredor Mariano Pastor Sevilla y sus principales cruces señalados">
            Vista referencial del corredor Mariano Pastor Sevilla (Ruta C) y sus principales cruces.
          </FotoProyecto>
        </section>

        <section className="vesmove-proyecto-bloque">
          <div>
            <h3>Prueba un escenario</h3>
            <ol>
              <li>Busca la avenida Pastor Sevilla en el simulador.</li>
              <li>Elige una hora y revisa los colores de las calles cercanas.</li>
              <li>Pulsa Iniciar demo. Elige ×10 para ver un minuto de viaje en seis segundos.</li>
            </ol>
            <p>
              La demo representa condiciones simuladas, sin datos de tráfico en
              vivo.
            </p>
            <a className="vesmove-abrir" href="#simulador">
              Abrir simulador <span aria-hidden="true">→</span>
            </a>
          </div>
          <FotoProyecto imagen="/pastor-sevilla-simulacion.webp" alt="Simulación de vehículos y semáforos en la avenida Pastor Sevilla">
            Simulación web en el corredor Mariano Pastor Sevilla.
          </FotoProyecto>
        </section>
        <nav className="vesmove-funciones" aria-label="Funciones de VesMove">
          <a href="#mapa"><FaMap aria-hidden="true" /><div><h3>Red vial</h3><p>Busca avenidas de Villa El Salvador y consulta los límites de los distritos de Lima.</p></div></a>
          <a href="#rutas"><FaRoute aria-hidden="true" /><div><h3>Comparador de rutas</h3><p>Elige el origen y el destino para comparar tiempos y distancias.</p></div></a>
          <a href="#simulador"><FaChartSimple aria-hidden="true" /><div><h3>Tráfico por hora</h3><p>Consulta los niveles de congestión guardados para la avenida Mariano Pastor Sevilla.</p></div></a>
        </nav>
      </section>}

      <footer className="vesmove-pie">
        <a className="vesmove-pie-marca" href="#inicio">
          VesMove
        </a>
        <span>Villa El Salvador, Lima</span>

        <nav className="vesmove-redes-pie" aria-label="Redes sociales de VesMove">
          {redes.map(({ nombre, Icono, clase, url }) => (
            <a key={nombre} className={`vesmove-red vesmove-red-${clase}`} href={url.replace(/^https:\/\/www\.tiktok\.com\/login\/?$/, "https://www.tiktok.com/")}
              target="_blank" rel="noopener noreferrer" aria-label={nombre} title={nombre}>
              <Icono aria-hidden="true" />
            </a>
          ))}
        </nav>
      </footer>

      {!enMapa && contacto && createPortal(contacto, document.body)}
    </div>
  );
}

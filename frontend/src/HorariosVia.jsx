import { useEffect, useState, useMemo } from "react";
import { corredor, nivel } from "./zonas";
const colores = ["#008762","#e38900","#d32742","#758496"];
const etiquetas = ["Fluido","Moderado","Lento","Sin datos"];
import L from "leaflet";
import { cargarTrafico, claveVia, horas } from "./trafico";
import "./HorariosVia.css";

const sinTramos = [];

export default function HorariosVia({ mapa, nombre, slot, setSlot, abrirInicial = false }) {
  const [visible, setVisible] = useState(abrirInicial);

  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const tramos = datos === null ? null : (datos.get(claveVia(nombre)) ?? sinTramos);
  const clave = claveVia(nombre);
  const lineas = useMemo(() => datos ? corredor(datos,clave) : [], [datos,clave]);
  const grupos = useMemo(() => {
    const lista = colores.map(()=>[]);
    for (const [t,p] of lineas) lista[nivel(t,slot)].push(p);
    return lista;
  },[lineas,slot]);

  useEffect(() => {
    if (!visible || !nombre || datos) return;
    let vigente = true;
    cargarTrafico()
      .then(valor => { if (vigente) setDatos(valor); })
      .catch(() => { if (vigente) setError("No se pudieron cargar los horarios. Cierra y vuelve a abrir el panel."); });
    return () => { vigente = false; };
  }, [datos, nombre, visible]);

  function alternar() {
    setError("");
    setVisible(actual => !actual);
  }

  if (!nombre) return null;

  return (
    <section className="vesmove-horarios" aria-label="Horarios de congestión">
      <button type="button" aria-expanded={visible} aria-controls="vesmove-horarios-via" onClick={alternar}>
        {visible ? "Ocultar horarios" : "Ver horarios"}
      </button>
      <div id="vesmove-horarios-via" hidden={!visible}>
        <p><strong>{nombre}</strong>{clave.endsWith("pastor sevilla") && " · hasta 300 m"}</p>
        {tramos?.length > 0 && <>
          <label htmlFor="vesmove-hora-via">Hora simulada en Lima</label>
          <select id="vesmove-hora-via" value={slot} onChange={evento => setSlot(Number(evento.target.value))}>
            {horas.map((hora, i) => <option key={hora} value={i}>{hora}</option>)}
          </select>
        </>}
        <p role="status">
          {error || (tramos === null ? "Cargando horarios…" : tramos.length === 0
            ? "No hay datos de horarios para esta vía."
            : "Tránsito simulado según la hora.")}
        </p>
        {!!lineas.length && <TraficoMapa mapa={mapa} grupos={grupos} visible={visible} contar />}
      </div>
    </section>
  );
}

export function TraficoMapa({ mapa, grupos, visible = true, contar = false }) {
  useEffect(() => {
    if (!mapa || !visible || !grupos) return;
    const capa = L.layerGroup();
    grupos.forEach((puntos,i)=>{
      if (puntos.length) L.polyline(puntos,{color:colores[i],weight:5,opacity:.96,
        interactive:false, dashArray:[null,"10 3","4 4","1 5"][i]}).addTo(capa);
    });
    capa.addTo(mapa);
    return () => capa.remove();
  }, [mapa, grupos, visible]);

  if (!visible || !grupos) return null;
  return <div className="vm-leyenda">{etiquetas.map((texto,i)=>
    (i!==3 || grupos[i].length>0) && <span key={texto}>
      <i style={{background:colores[i]}}/>{texto}{contar && " ("+grupos[i].length+")"}
    </span>)}</div>;
}

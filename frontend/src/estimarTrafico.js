import { cargarTrafico, claveVia, horas } from "./trafico.js";
import { buscarZona, nivel } from "./zonas.js";

export function estimarRutas(rutas, datos, slot, pintar = false) {
  return rutas.map(ruta => {
    let demora = 0, cubiertos = 0, transcurrido = 0;
    const zonas = new Set();
    const trazos = [[],[],[],[]];
    const pasos = ruta.legs?.flatMap(leg => leg.steps ?? []) ?? [];
    for (const paso of pasos.length ? pasos : [ruta]) {
      const puntos = paso.geometry?.coordinates ?? [];
      const nombre = claveVia(paso.name || "");
      const duracion = paso.duration ?? 0;
      let extra = 0;
      if (paso.distance > 0) for (let i=1;i<puntos.length;i++) {
        const [x,y] = puntos[i-1];
        const dx = puntos[i][0]-x, dy = puntos[i][1]-y;
        const longitud = Math.hypot(dx*108680,dy*111195);
        const n = Math.ceil(longitud/20);
        for (let j=0;j<n;j++) {
          const f = (j+.5)/n;
          const tramo = buscarZona(datos,[y+dy*f,x+dx*f],dx*108680,dy*111195,nombre);
          const franja = (slot+Math.floor(transcurrido/1800))%48;
          const kmh = tramo?.velocidades?.[franja];
          const metros = longitud/n;
          const base = metros*duracion/paso.distance;
          transcurrido += base;
          if (pintar) {
            const grupo = kmh ? nivel(tramo,franja) : 3;
            trazos[grupo].push([[y+dy*j/n,x+dx*j/n],[y+dy*(j+1)/n,x+dx*(j+1)/n]]);
          }
          if (!kmh) continue;
          zonas.add(tramo.nombre);
          cubiertos += metros;
          // Ajustar la parte móvil del tiempo, conservando las maniobras de Mapbox.
          const libre = Math.max(...tramo.velocidades);
          const retraso = metros*3.6*(1/kmh-1/libre);
          transcurrido += retraso;
          extra += retraso;
        }
      }
      if (!paso.distance || puntos.length<2) transcurrido += duracion;
      demora += extra;
    }
    const cobertura = Math.min(100, 100 * cubiertos / ruta.distance) || 0;
    return { ...ruta, trazos, zonas: [...zonas], demora, cobertura, duracionEstimada: ruta.duration + demora, horaTrafico: horas[slot] };
  }).sort((a,b)=>a.duracionEstimada-b.duracionEstimada);
}

export async function ordenarConTrafico(rutas, slot, signal) {
  try {
    const datos = await cargarTrafico();
    signal.throwIfAborted();
    return estimarRutas(rutas, datos, slot);
  } catch {
    signal.throwIfAborted();
    return rutas;
  }
}

export async function sugerirHora(ruta, slot, signal) {
  if (!ruta.cobertura || ruta.demora < 60) return null;
  const datos = await cargarTrafico();
  signal.throwIfAborted();
  let mejor = ruta;
  for (let siguiente = slot + 1; siguiente <= slot + 6; siguiente++) {
    const [estimada] = estimarRutas([ruta], datos, siguiente % horas.length);
    if (estimada.duracionEstimada < mejor.duracionEstimada) mejor = { ...estimada, diaSiguiente: siguiente >= horas.length };
  }
  const ahorro = Math.floor((ruta.duracionEstimada - mejor.duracionEstimada) / 60);
  return ahorro > 0 ? { hora: mejor.horaTrafico + (mejor.diaSiguiente ? " del día siguiente" : ""), ahorro } : null;
}

export const niveles = {
  fluido: ['Fluido', '#079061'],
  moderado: ['Moderado', '#f5a00b'],
  congestionado: ['Lento', '#ea4940'],
  severo: ['Muy lento', '#991b45'],
  desconocido: ['Sin datos', '#91a1b4'],
}

const fuentes = {
  mapbox: ['Mapbox', 'cobertura_mapbox_pct'],
  horario: ['Estimado por hora', 'cobertura_horaria_pct'],
  sin_datos: ['Sin datos', 'sin_datos_pct'],
}

export function coberturaRuta(plan) {
  return Object.entries(fuentes).flatMap(([id, [nombre, campo]]) => {
    const porcentaje = plan[campo]
    return porcentaje > 0 ? [{ id, nombre, porcentaje }] : []
  })
}

export function nombreFuente(plan, general) {
  if (plan.fuente_ruta === 'local') return 'Simulación local'
  switch (plan.fuente_trafico || general) {
    case 'mixto': return 'Mapbox + estimación por horario'
    case 'mapbox': return 'Mapbox · tráfico actual'
    case 'sin_datos': return 'Sin datos de tráfico'
    case 'horario': return 'Estimación por horario'
    default: return 'OSRM · estimación por horario'
  }
}

// Una sola capa por combinación de fuente y color, aun en recorridos largos.
export function trazosRuta(plan) {
  const puntos = plan.geometria.coordinates
  const capas = new Map()
  let inicio = 0
  for (const { desde, hasta, estado, fuente } of plan.tramos_trafico || []) {
    if (desde !== inicio || !Number.isInteger(hasta) || hasta <= desde || hasta >= puntos.length ||
        !Object.hasOwn(niveles, estado) || !Object.hasOwn(fuentes, fuente)) return []
    const id = fuente + '-' + estado
    const [nivel, color] = niveles[estado]
    const nombre = fuente === 'sin_datos' ? 'Sin datos de tráfico' : fuentes[fuente][0] + ' · ' + nivel
    if (!capas.has(id)) capas.set(id, { nombre, color, fuente, lineas: [] })
    capas.get(id).lineas.push(puntos.slice(desde, hasta + 1).map(([x, y]) => [y, x]))
    inicio = hasta
  }
  return inicio === puntos.length - 1 ? [...capas.values()] : []
}

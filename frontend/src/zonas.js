// Coordenadas locales en metros para Lima. Entrada [latitud, longitud].
const proyectar = ([lat, lon]) => [lon * 108680, lat * 111195]
const indices = new WeakMap()
const celda = x => Math.floor(x / 100)

function indice(datos) {
  if (indices.has(datos)) return indices.get(datos)
  const red = new Map()
  for (const [nombre, tramos] of datos) for (const tramo of tramos) {
    const puntos = tramo.puntos.map(proyectar)
    for (let i = 1; i < puntos.length; i++) {
      const [x,y] = puntos[i-1], [u,v] = puntos[i]
      const dx = u-x, dy = v-y, largo = Math.hypot(dx,dy)
      if (!largo) continue
      const segmento = { x,y,dx,dy,largo,nombre,tramo }
      for (let a=celda(Math.min(x,u)); a<=celda(Math.max(x,u)); a++)
        for (let b=celda(Math.min(y,v)); b<=celda(Math.max(y,v)); b++) {
          const id = a+','+b
          if (!red.has(id)) red.set(id, [])
          red.get(id).push(segmento)
        }
    }
  }
  indices.set(datos,red)
  return red
}

function distancia(x,y,s) {
  const t = Math.min(1, Math.max(0, ((x-s.x)*s.dx+(y-s.y)*s.dy)/s.largo**2))
  return Math.hypot(x-s.x-t*s.dx,y-s.y-t*s.dy)
}

export function buscarZona(datos,punto,dx,dy,nombre) {
  const [x,y] = proyectar(punto), red = indice(datos)
  let mejor, coste = Infinity
  for (let a=celda(x)-1;a<=celda(x)+1;a++)
    for (let b=celda(y)-1;b<=celda(y)+1;b++)
      for (const s of red.get(a+','+b) || []) {
        if (Math.abs(dx*s.dx+dy*s.dy)<0.85*Math.hypot(dx,dy)*s.largo) continue
        const d = distancia(x,y,s)
        const coincide = nombre === s.nombre
        if (d > (coincide ? 20 : 9)) continue
        const valor = d + (coincide ? 0 : 10)
        if (valor < coste) { mejor = s.tramo; coste = valor }
      }
  return mejor
}

export function nivel(tramo,slot) {
  const v = tramo.velocidades?.[slot]
  if (!v) return 3
  const razon = v / Math.max(...tramo.velocidades)
  return tramo.altos?.includes(slot) || razon < .48 ? 2 : razon < .75 ? 1 : 0
}

const corredores = new WeakMap()
export function corredor(datos,clave) {
  const eje = datos.get(clave) || []
  if (!clave.endsWith('pastor sevilla')) return eje.map(t=>[t,t.puntos])
  if (corredores.has(eje)) return corredores.get(eje)
  const red = new Map(), resultado = []
  for (const [llave,lista] of indice(datos)) {
    const ejeLocal = lista.filter(s=>s.nombre===clave)
    if (!ejeLocal.length) continue
    const [i,j] = llave.split(',').map(Number)
    for (let a=i-3;a<=i+3;a++) for (let b=j-3;b<=j+3;b++) {
      const id = a+','+b
      if (!red.has(id)) red.set(id, new Set())
      for (const s of ejeLocal) red.get(id).add(s)
    }
  }
  function dentro(p) {
    const [x,y] = proyectar(p)
    for (const s of red.get(celda(x)+','+celda(y)) || [])
          if (s.nombre===clave && distancia(x,y,s)<=300) return true
    return false
  }
  // Recortar también calles largas que atraviesan el corredor.
  for (const tramos of datos.values()) for (const t of tramos) {
    if (!t.puntos.length) continue
    let anterior = t.puntos[0], activo = dentro(anterior), linea = activo ? [anterior] : []
    for (const fin of t.puntos.slice(1)) {
      const inicio = anterior
      const n = Math.ceil(Math.hypot((fin[0]-inicio[0])*111195,(fin[1]-inicio[1])*108680)/15)
      for (let j=1;j<=n;j++) {
        const p = inicio.map((v,k)=>v+(fin[k]-v)*j/n)
        const ok = dentro(p)
        if (ok !== activo) {
          let si = ok ? p : anterior, no = ok ? anterior : p
          for (let k=0;k<9;k++) {
            const medio = [(si[0]+no[0])/2,(si[1]+no[1])/2]
            if (dentro(medio)) si = medio
            else no = medio
          }
          linea.push(si)
          if (!ok) { resultado.push([t,linea]); linea=[] }
        }
        if (ok && j===n) linea.push(p)
        anterior=p
        activo=ok
      }
    }
    if (linea.length>1) resultado.push([t,linea])
  }
  corredores.set(eje,resultado)
  return resultado
}

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { estimarRutas } from '../src/estimarTrafico.js'
import { corredor, nivel } from '../src/zonas.js'
import { claveVia, horaLima } from '../src/trafico.js'
const avenida = claveVia("Pastor Sevilla")
const velocidades = Array(48).fill(60)
velocidades[16] = 10
const tramo = {nombre:avenida, puntos:[[-12.21,-76.94],[-12.21,-76.93]],velocidades}
const datos = new Map([[avenida,[tramo]]])
const ruta = {duration:100,distance:1087,geometry:{coordinates:tramo.puntos.map(([a,b])=>[b,a])}}
const otra = {duration:155,distance:1400,geometry:{coordinates:[[-76.94,-12.21],[-76.935,-12.214],[-76.93,-12.21]]}}
test('Cambio de alternativa a las 08:00, sin modificar el tiempo base',()=>{
  const rutas = [ruta,otra]
  const libre = estimarRutas(rutas,datos,4)
  const pico = estimarRutas(rutas,datos,16)
  assert.equal(libre[0].geometry,ruta.geometry)
  assert.equal(pico[0].geometry,otra.geometry)
  assert.ok(pico[1].cobertura>99)
  assert.equal(pico[0].duracionEstimada,155)
  assert.equal(ruta.duration,100)
  assert.equal(horaLima(new Date('2026-12-17T13:05:00Z')),16)
})
test('Recorta una transversal a ambos lados de los 300 metros',()=>{
  const cruce={...tramo,puntos:[[-12.22,-76.935],[-12.20,-76.935]]}
  const red=new Map([[avenida,[{...tramo}]],['otra',[cruce]]])
  const puntos=corredor(red,avenida).find(([t])=>t===cruce)[1]
  for(const [lat] of puntos) assert.ok(Math.abs(Math.abs(lat+12.21)*111195-300)<.1)
})
test('Datos incluidos en VesMove y variación por hora',()=>{
  const red=new Map()
  for(const t of JSON.parse(fs.readFileSync(new URL('../public/ves-horarios.json',import.meta.url)))){
    const c=claveVia(t.nombre)
    if(!red.has(c))red.set(c,[])
    red.get(c).push(t)
  }
  const zona=corredor(red,avenida)
  assert.ok(zona.length>red.get(avenida).length)
  assert.ok(zona.some(([t])=>nivel(t,4)!==nivel(t,16)))
  const lineas=zona.map(([t,p])=>[t,p.length])
  assert.ok(lineas.every(([,n])=>n>=2))
  console.log(zona.length,'segmentos en el corredor')
})

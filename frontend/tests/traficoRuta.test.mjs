import test from 'node:test'
import assert from 'node:assert/strict'
import { coberturaRuta, nombreFuente, trazosRuta } from '../src/traficoRuta.js'

const plan = {
  geometria: {coordinates:[[0,10],[1,11],[2,12],[3,13],[4,14]]},
  tramos_trafico:[
    {desde:0,hasta:1,fuente:'mapbox',estado:'fluido'},
    {desde:1,hasta:2,fuente:'horario',estado:'fluido'},
    {desde:2,hasta:3,fuente:'mapbox',estado:'fluido'},
    {desde:3,hasta:4,fuente:'sin_datos',estado:'desconocido'},
  ],
  fuente_trafico: 'mixto', cobertura_mapbox_pct:50,cobertura_horaria_pct:25,sin_datos_pct:25,
}

test('Une capas del mismo origen sin dibujar rectas entre tramos separados', () => {
  const capas = trazosRuta(plan)
  assert.equal(capas.length,3)
  assert.deepEqual(capas[0].lineas,[[[10,0],[11,1]],[[12,2],[13,3]]])
  assert.equal(capas[1].fuente,'horario')
  assert.equal(capas[2].nombre,'Sin datos de tráfico')
})

test('La ruta seleccionada comunica su mezcla de fuentes', () => {
  assert.equal(nombreFuente(plan,'mapbox'),'Mapbox + estimación por horario')
  assert.deepEqual(coberturaRuta(plan).map(r=>r.porcentaje),[50,25,25])
  assert.equal(nombreFuente({fuente_trafico:'horario'},'mapbox'),'Estimación por horario')
})

test('Compatibilidad con rutas incompletas y simulación sin capas', () => {
  assert.deepEqual(trazosRuta({...plan,tramos_trafico:plan.tramos_trafico.slice(1)}),[])
  assert.deepEqual(trazosRuta({geometria:plan.geometria}),[])
  assert.equal(nombreFuente({fuente_ruta:'local'}),'Simulación local')
})

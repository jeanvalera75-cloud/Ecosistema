package com.example.vesmove

import com.example.vesmove.routing.SmartRouteService
import org.junit.Assert.*
import org.junit.Test

class TrafficTest {
    private val body = """{
      "fuente_trafico":"mapbox", "recomendada":0,
      "rutas":[{"distancia_m":300, "tiempo_estimado_s":45.25,
        "geometria":{"coordinates":[[-76.94,-12.2],[-76.94,-12.201],[-76.94,-12.202],[-76.94,-12.203]]},
        "fuente_trafico":"mixto","cobertura_mapbox_pct":30.6,"cobertura_horaria_pct":60.4,"sin_datos_pct":9,
        "tramos_trafico":[
          {"desde":0,"hasta":1,"fuente":"mapbox","estado":"fluido"},
          {"desde":1,"hasta":2,"fuente":"horario","estado":"moderado"},
          {"desde":2,"hasta":3,"fuente":"sin_datos","estado":"desconocido"}
        ]}]
    }"""

    @Test fun readsMixedTraffic() {
        val route = SmartRouteService().parse(body)
        assertEquals(45.25, route.duracionSegundos, 0.001)
        assertTrue(route.fuente.contains("estimación"))
        assertEquals(listOf("mapbox","horario","sin_datos"), route.traffic.bands.map { it.source })
        assertTrue(route.traffic.legend.contains("30,6 %"))
        assertTrue(route.traffic.legend.contains("Sin datos"))
    }

    @Test fun noLayersForCorruptIndexes() {
        val route = SmartRouteService().parse(body.replace("\"hasta\":3", "\"hasta\":99"))
        assertTrue(route.traffic.bands.isEmpty())
        assertEquals(4, route.puntos.size)
    }

    @Test fun supportsOlderServer() {
        val route = SmartRouteService().parse(body.replace("tramos_trafico","old").replace("mixto","mapbox"))
        assertTrue(route.traffic.bands.isEmpty())
        assertEquals("Mapbox · tráfico actual", route.fuente)
    }
}

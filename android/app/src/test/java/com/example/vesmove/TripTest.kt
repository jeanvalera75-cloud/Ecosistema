package com.example.vesmove

import com.example.vesmove.simulation.Playback
import com.example.vesmove.simulation.TripPlan
import com.example.vesmove.routing.OsrmService
import com.example.vesmove.navigation.RouteTracker
import org.junit.Assert.*
import org.junit.Test
import org.maplibre.android.geometry.LatLng

class TripTest {
    private val response = """{"rutas":[{
        "geometria":{"coordinates":[[-77,-12],[-77,-12],[-77,-11]]},
        "distancia_m":100,"tiempo_estimado_s":12,"movimiento_s":10,
        "eventos":[{"llegada_s":5,"espera_s":2,"fraccion":0.5}]
    }]}"""

    private fun invalid(body: String) {
        assertThrows(Exception::class.java) { TripPlan.parse(body) }
    }

    @Test fun emptyRoutes() = invalid("""{"rutas":[]}""")
    @Test fun missingGeometry() = invalid("""{"rutas":[{}]}""")
    @Test fun emptyCoordinates() = invalid(response.replace("[[-77,-12],[-77,-12],[-77,-11]]", "[]"))
    @Test fun invalidLatitude() = invalid(response.replace("-11", "91"))
    @Test fun zeroLength() = invalid(response.replace("-11", "-12"))
    @Test fun invalidSignal() = invalid(response.replace("0.5", "1.2"))
    @Test fun negativeWait() = invalid(response.replace("espera_s\":2", "espera_s\":-1"))
    @Test fun missingDuration() = invalid(response.replace("movimiento_s", "otro"))

    @Test fun interpolatesAfterRemovingRepeatedPoints() {
        val route = TripPlan.parse(response).single()
        assertEquals(2, route.points.size)
        assertEquals(-11.5, route.position(0.5).first.latitude, 1e-6)
        assertEquals(-77.0, route.position(1.0).first.longitude, 1e-6)
    }

    @Test fun stopAndResume() {
        val state = Playback(TripPlan.parse(response).single(), 5)
        state.advance(1200)
        assertTrue(state.stopped)
        assertEquals(0.5, state.fraction, 0.001)
        assertEquals(1.0, state.waitSeconds, 0.001)
        state.advance(400)
        assertFalse(state.stopped)
        assertEquals(1, state.crossed)
        assertEquals(0.6, state.fraction, 0.001)
        state.advance(1000)
        assertTrue(state.done)
        assertEquals(12.0, state.seconds, 0.001)
        assertEquals(1.0, state.fraction, 0.001)
    }

    @Test fun fastForwardCountsSkippedEvents() {
        val state = Playback(TripPlan.parse(response).single(), 60)
        state.advance(250)
        assertEquals(1, state.crossed)
        assertEquals(2.0, state.waitSeconds, 0.001)
        assertTrue(state.done)
    }

    @Test fun osrmNoRoute() {
        assertThrows(Exception::class.java) { OsrmService().parse("""{"code":"Ok","routes":[]}""") }
    }

    @Test fun distanceToSegmentNotJustVertices() {
        val points = listOf(LatLng(-12.0, -77.0), LatLng(-12.0, -76.99))
        assertEquals(0.0, RouteTracker().distanciaRuta(-12.0, -76.995, points), 0.01)
        assertEquals(111.2, RouteTracker().distanciaRuta(-12.001, -76.995, points), 0.1)
    }
}

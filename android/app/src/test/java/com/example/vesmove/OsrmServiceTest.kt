package com.example.vesmove

import com.example.vesmove.routing.OsrmService
import org.junit.Assert.*
import org.junit.Test

class OsrmServiceTest {
    private val body = """{"code":"Ok","routes":[{
        "distance":1500,"duration":90,
        "geometry":{"coordinates":[[-77,-12],[-76.99,-12]]}
    }]}"""

    @Test fun readsGeoJsonAndConvertsUnits() {
        val route = OsrmService().parse(body)
        assertEquals(-77.0, route.puntos.first().longitude, 0.0)
        assertEquals(-12.0, route.puntos.first().latitude, 0.0)
        assertEquals(1.5, route.distanciaKilometros, 0.0)
        assertEquals(1.5, route.duracionMinutos, 0.0)
    }

    @Test fun rejectsNegativeTime() {
        assertThrows(IllegalArgumentException::class.java) {
            OsrmService().parse(body.replace(":90", ":-1"))
        }
    }

    @Test fun rejectsInvalidLongitude() {
        assertThrows(IllegalArgumentException::class.java) {
            OsrmService().parse(body.replace("-77", "181"))
        }
    }
}

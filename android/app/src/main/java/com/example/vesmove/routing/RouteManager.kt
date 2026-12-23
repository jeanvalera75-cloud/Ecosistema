package com.example.vesmove.routing

import com.example.vesmove.model.RouteData
import org.maplibre.android.geometry.LatLng

class RouteManager {
    private val pending = LatestRequest()
    private var cerrado = false

    fun calcularRuta(
        origen: LatLng,
        destino: LatLng,
        onSuccess: (RouteData) -> Unit,
        onError: (String) -> Unit
    ) {
        if (cerrado) return
        // La web y Android consultan el mismo motor. Ante una caída del servidor
        // solo el planificador público puede acudir directamente a OSRM.
        val shared = SmartRouteService()
        pending.send(shared.request(origen, destino), shared::parse) { result ->
            result.fold(onSuccess) {
                val direct = OsrmService()
                pending.send(direct.request(origen, destino), direct::parse) { retry ->
                    retry.fold(onSuccess) { error -> onError(error.message ?: "Ruta no disponible") }
                }
            }
        }
    }

    fun invalidarSolicitud() = pending.cancel()

    fun cerrar() {
        cerrado = true
        invalidarSolicitud()
    }
}

interface RouteService {
    fun request(origen: LatLng, destino: LatLng): okhttp3.Request
    fun parse(body: String): RouteData
}

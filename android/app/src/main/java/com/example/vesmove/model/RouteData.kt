package com.example.vesmove.model

import org.maplibre.android.geometry.LatLng

// ==========================================
// MODELO DE DATOS DE LA RUTA
// ==========================================

data class RouteData(
    val puntos: List<LatLng>,
    val distanciaMetros: Double,
    val duracionSegundos: Double,
    val fuente:String="OSRM · sin tráfico actual",
    val traffic: RouteTraffic = RouteTraffic.empty
) {

    init {
        require(distanciaMetros.isFinite() && distanciaMetros >= 0 &&
            duracionSegundos.isFinite() && duracionSegundos >= 0) { "Distancia o duración inválida" }
        require(puntos.size >= 2 && puntos.all {
            it.latitude in -90.0..90.0 && it.longitude in -180.0..180.0
        }) { "Geometría de ruta inválida" }
    }

    val distanciaKilometros: Double
        get() = distanciaMetros / 1000.0

    val duracionMinutos: Double
        get() = duracionSegundos / 60.0
}

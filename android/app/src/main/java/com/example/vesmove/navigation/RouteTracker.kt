package com.example.vesmove.navigation

import android.location.Location
import org.maplibre.android.geometry.LatLng
import kotlin.math.*

/** Detecta desvíos respecto a segmentos, no solamente a vértices. */
class RouteTracker {
    private var consecutivas = 0
    fun reiniciar() { consecutivas = 0 }

    fun confirmarDesvio(location: Location, puntos: List<LatLng>): Boolean {
        if (puntos.size < 2 || !location.hasAccuracy() ||
            !location.accuracy.isFinite() || location.accuracy !in 0f..20f) {
            reiniciar()
            return false
        }
        val distancia = distanciaRuta(location.latitude, location.longitude, puntos)
        // Margen conservador: la incertidumbre GPS no cuenta como desvío.
        consecutivas = if (distancia > 30.0 + location.accuracy) {
            (consecutivas + 1).coerceAtMost(3)
        } else 0
        return consecutivas >= 3
    }

    fun distanciaRuta(lat: Double, lon: Double, puntos: List<LatLng>): Double {
        val radio = 6371000.0
        val escala = cos(Math.toRadians(lat))
        fun x(p: LatLng) = radio * Math.toRadians(p.longitude - lon) * escala
        fun y(p: LatLng) = radio * Math.toRadians(p.latitude - lat)
        var minima = Double.POSITIVE_INFINITY
        for (i in 0 until puntos.lastIndex) {
            val ax = x(puntos[i]); val ay = y(puntos[i])
            val dx = x(puntos[i + 1]) - ax; val dy = y(puntos[i + 1]) - ay
            val longitud2 = dx * dx + dy * dy
            val t = if (longitud2 == 0.0) 0.0 else
                (-(ax * dx + ay * dy) / longitud2).coerceIn(0.0, 1.0)
            minima = min(minima, hypot(ax + t * dx, ay + t * dy))
        }
        return minima
    }
}

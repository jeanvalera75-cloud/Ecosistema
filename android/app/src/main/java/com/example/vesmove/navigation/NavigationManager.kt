package com.example.vesmove.navigation

import android.location.Location
import com.example.vesmove.model.RouteData
import org.maplibre.android.geometry.LatLng

// Estado y lógica de navegación, independientes de la interfaz.
class NavigationManager {

    var activa = false
        private set

    var direccionActual = 0.0
        private set

    // Velocidad filtrada para el futuro panel de navegación.
    var velocidadMetrosSegundo: Double? = null
        private set

    val velocidadKilometrosHora: Double?
        get() = velocidadMetrosSegundo?.times(3.6)

    private var direccionInicializada = false
    private var enMovimiento = false
    private var ultimoTiempo = 0L

    fun iniciar(
        posicion: LatLng?,
        destino: LatLng?,
        ruta: RouteData?
    ): Boolean {
        if (posicion == null || destino == null ||
            ruta == null || ruta.puntos.size < 2) return false

        activa = true
        return true
    }

    fun finalizar() {
        activa = false
    }

    // No mostrar una velocidad antigua durante una interrupción del GPS.
    fun invalidarMediciones() {
        velocidadMetrosSegundo = null
        enMovimiento = false
        direccionInicializada = false
        ultimoTiempo = 0L
    }

    fun actualizarUbicacion(location: Location) {
        val tiempo = location.elapsedRealtimeNanos
        if (tiempo <= ultimoTiempo) return
        val intervalo = (tiempo - ultimoTiempo) / 1e9
        val reiniciarFiltro = ultimoTiempo == 0L || intervalo > 10.0
        ultimoTiempo = tiempo

        if (reiniciarFiltro) {
            velocidadMetrosSegundo = null
            enMovimiento = false
            direccionInicializada = false
        }

        // No confundir ausencia de velocidad con velocidad cero.
        if (!location.hasSpeed() || !location.speed.isFinite() ||
            location.speed < 0f ||
            (location.hasSpeedAccuracy() &&
                    (!location.speedAccuracyMetersPerSecond.isFinite() ||
                            location.speedAccuracyMetersPerSecond > 3f))) {
            velocidadMetrosSegundo = null
            enMovimiento = false
            return
        }

        val velocidad = location.speed.toDouble()
        // Histéresis: evita alternar entre detenido y movimiento.
        enMovimiento = if (enMovimiento) velocidad > 0.5 else velocidad >= 1.5
        val anterior = velocidadMetrosSegundo
        velocidadMetrosSegundo = when {
            !enMovimiento && velocidad <= 0.5 -> 0.0
            anterior == null -> velocidad
            else -> anterior + 0.5 * (velocidad - anterior)
        }

        // Conservar el rumbo cuando no hay movimiento suficiente.
        if (!enMovimiento || velocidad < 1.5 || !location.hasBearing() ||
            !location.bearing.isFinite() ||
            (location.hasBearingAccuracy() &&
                    (!location.bearingAccuracyDegrees.isFinite() ||
                            location.bearingAccuracyDegrees > 45f))) return

        val rumbo = normalizarAngulo(location.bearing.toDouble())
        if (!direccionInicializada) {
            direccionActual = rumbo
            direccionInicializada = true
            return
        }

        // Interpolar por el arco más corto, incluso al cruzar el norte.
        val diferencia = normalizarAngulo(rumbo - direccionActual + 180.0) - 180.0
        direccionActual = normalizarAngulo(direccionActual + 0.5 * diferencia)
    }

    private fun normalizarAngulo(angulo: Double): Double =
        ((angulo % 360.0) + 360.0) % 360.0
}

package com.example.vesmove.simulation

import org.json.JSONObject
import org.maplibre.android.geometry.LatLng
import kotlin.math.*

data class SignalEvent(val arrival: Double, val waitSeconds: Double, val fraction: Double)

class TripPlan private constructor(
    val points: List<LatLng>,
    val meters: Double,
    val total: Double,
    val moving: Double,
    val events: List<SignalEvent>,
    val local: Boolean
) {
    private val lengths = DoubleArray(points.size)
    init {
        for (i in 1 until points.size) {
            val a = points[i - 1]
            val b = points[i]
            val lat = Math.toRadians(b.latitude - a.latitude)
            val lon = Math.toRadians(b.longitude - a.longitude)
            val h = sin(lat / 2).pow(2) + cos(Math.toRadians(a.latitude)) *
                cos(Math.toRadians(b.latitude)) * sin(lon / 2).pow(2)
            lengths[i] = lengths[i - 1] + 12742000 * asin(sqrt(h.coerceIn(0.0, 1.0)))
        }
        require(lengths.last() > 0) { "Ruta sin desplazamiento" }
    }

    fun position(fraction: Double): Pair<LatLng, Int> {
        val target = fraction.coerceIn(0.0, 1.0) * lengths.last()
        val index = lengths.binarySearch(target)
        val i = (if (index < 0) index.inv() else index).coerceIn(1, points.lastIndex)
        val a = points[i - 1]
        val b = points[i]
        val k = (target - lengths[i - 1]) / (lengths[i] - lengths[i - 1])
        return LatLng(a.latitude + (b.latitude - a.latitude) * k,
            a.longitude + (b.longitude - a.longitude) * k) to i
    }

    companion object {
        fun parse(body: String): List<TripPlan> {
            val routes = JSONObject(body).getJSONArray("rutas")
            require(routes.length() > 0) { "No se encontraron rutas" }
            return List(routes.length()) { index ->
                val route = routes.getJSONObject(index)
                val coords = route.getJSONObject("geometria").getJSONArray("coordinates")
                val points = mutableListOf<LatLng>()
                for (i in 0 until coords.length()) {
                    val pair = coords.getJSONArray(i)
                    val lat = pair.getDouble(1)
                    val lon = pair.getDouble(0)
                    require(lat in -90.0..90.0 && lon in -180.0..180.0)
                    val point = LatLng(lat, lon)
                    if (points.lastOrNull() != point) points.add(point)
                }
                require(points.size >= 2) { "Geometría incompleta" }
                val meters = route.getDouble("distancia_m")
                val total = route.getDouble("tiempo_estimado_s")
                val moving = route.getDouble("movimiento_s")
                require(listOf(meters, total, moving).all { it.isFinite() && it > 0 })
                val signals = route.getJSONArray("eventos")
                var previous = 0.0
                val events = List(signals.length()) { i ->
                    val signal = signals.getJSONObject(i)
                    val arrival = signal.getDouble("llegada_s")
                    val wait = signal.getDouble("espera_s")
                    require(arrival in previous..total && wait.isFinite() && wait >= 0)
                    previous = arrival
                    val fraction = if (wait > 0) signal.getDouble("fraccion") else 0.0
                    require(fraction in 0.0..1.0)
                    SignalEvent(arrival, wait, fraction)
                }
                TripPlan(points, meters, total, moving, events, route.optString("fuente_ruta") == "local")
            }
        }
    }
}

// El tiempo se acumula solo mientras la pantalla está activa.
class Playback(val route: TripPlan, var factor: Int) {
    var seconds = 0.0
        private set
    var crossed = 0
        private set
    private var completedWait = 0.0
    private var completedStops = 0
    val done get() = seconds >= route.total
    private val current get() = route.events.getOrNull(crossed)?.takeIf { seconds >= it.arrival && !done }
    val stopped get() = current != null
    val waitSeconds get() = completedWait + (current?.let { seconds - it.arrival } ?: 0.0)
    val fraction get() = if (done) 1.0 else current?.fraction ?: ((seconds - waitSeconds) / route.moving).coerceIn(0.0, 1.0)

    fun advance(milliseconds: Long) {
        seconds = (seconds + milliseconds * 0.001 * factor).coerceAtMost(route.total)
        while (crossed < route.events.size) {
            val event = route.events[crossed]
            if (seconds < event.arrival + event.waitSeconds) break
            completedWait += event.waitSeconds
            if (event.waitSeconds > 0) completedStops++
            crossed++
        }
    }

    // Los demás vehículos respetan las paradas del trayecto y mantienen distancia.
    fun fleet(count:Int):List<LatLng> = (1 until count).mapNotNull { i ->
        val fractionBehind=fraction - (i * 26.0 / route.meters)
        if(fractionBehind<=0.0 || done) null else route.position(fractionBehind).first
    }

    fun description(): String {
        val speed = if (stopped || done) 0.0 else route.meters * 3.6 / route.moving
        val status = when {
            done -> "Finalizado"
            stopped -> "Esperando semáforo"
            else -> "Circulando"
        }
        return "%s · %.0f km/h\n%.2f km · %.0f s / %.0f s\nSemáforos %d/%d · Paradas %d · Espera %.0f s"
            .format(status, speed, route.meters * fraction / 1000, seconds, route.total,
                crossed, route.events.size, completedStops + (if (stopped) 1 else 0), waitSeconds)
    }
}

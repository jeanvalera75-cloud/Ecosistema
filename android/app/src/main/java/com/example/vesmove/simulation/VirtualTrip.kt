package com.example.vesmove.simulation

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.example.vesmove.account.AccountStore
import com.example.vesmove.account.ApiError
import com.example.vesmove.routing.LatestRequest
import org.json.JSONArray
import org.json.JSONObject
import org.maplibre.android.geometry.LatLng

class VirtualTrip {
    private val handler = Handler(Looper.getMainLooper())
    private val pending = LatestRequest()

    var planning = false
        private set

    fun stop() {
        planning = false
        pending.cancel()
        handler.removeCallbacksAndMessages(null)
    }

    fun plan(o: LatLng, d: LatLng, signals: JSONArray, speed: Int?, schedule:SimulationManager.State, callback: (Result<List<TripPlan>>) -> Unit) {
        stop()
        fun point(p: LatLng) = JSONObject().put("lat", p.latitude).put("lon", p.longitude)
        val body = JSONObject().put("origen", point(o)).put("destino", point(d)).put("semaforos", signals)
        body.put("dia",schedule.dia).put("hora",schedule.hora)
        if(speed!=null) body.put("velocidad",speed)
        val account = AccountStore.user ?: return callback(Result.failure(ApiError(401, "Inicia sesión")))
        val request = AccountStore.api.request("/simulation/trip",account,body)
        planning = true
        pending.send(request, TripPlan::parse) { result ->
            planning = false
            callback(result)
        }
    }

    fun play(state: Playback, reverse: Playback? = null, update: (LatLng, List<LatLng>?) -> Unit) {
        stop()
        var previous = SystemClock.elapsedRealtime()
        var nextRefresh = 0L
        val task = object : Runnable {
            override fun run() {
                val now = SystemClock.elapsedRealtime()
                state.advance(now - previous)
                reverse?.advance(now - previous)
                previous = now
                val (position, i) = state.route.position(state.fraction)
                val remaining = when {
                    state.done -> emptyList()
                    now < nextRefresh -> null
                    else -> {
                        nextRefresh = now + 200
                        val points = state.route.points
                        listOf(position) + points.subList(i, points.size)
                    }
                }
                update(position, remaining)
                if (!state.done || reverse?.done == false) handler.postDelayed(this, 33)
            }
        }
        handler.post(task)
    }
}

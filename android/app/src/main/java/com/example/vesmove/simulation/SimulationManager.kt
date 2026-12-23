package com.example.vesmove.simulation

import android.os.Handler
import android.os.Looper
import com.example.vesmove.account.AccountStore
import com.example.vesmove.account.ApiError
import org.json.JSONObject
import java.util.concurrent.Executors

class SimulationManager {
    data class State(val activo: Boolean, val dia: String, val hora: Int, val tramos: Int)
    private val executor = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private var closed = false
    private var generation = 0
    fun status(callback: (Result<State>) -> Unit) = request(null, callback)
    fun select(state: State, callback: (Result<State>) -> Unit) = request(state, callback)
    private fun request(state: State?, callback: (Result<State>) -> Unit) {
        if (closed) return
        val id = ++generation
        val account = AccountStore.user
        executor.execute {
            val result = runCatching {
                if (account == null) throw ApiError(401, "Inicia sesión")
                val path = if (state == null) "status" else "select"
                val body = state?.let { JSONObject().put("activo", it.activo).put("dia", it.dia).put("hora", it.hora) }
                val json = JSONObject(AccountStore.api.fetch("/simulation/$path", account, body))
                State(json.getBoolean("activo"), json.getString("dia"), json.getInt("hora"), json.getInt("tramos"))
            }
            handler.post { if (!closed && id == generation) callback(result) }
        }
    }
    fun cancel() { generation++ }
    fun close() { closed = true; executor.shutdownNow(); handler.removeCallbacksAndMessages(null) }
}

package com.example.vesmove.traffic

import android.os.Handler
import android.os.Looper
import com.example.vesmove.account.AccountStore
import java.util.concurrent.Executors
import org.maplibre.geojson.FeatureCollection

// Invocar iniciar/detener/cerrar desde el hilo principal.
class TrafficManager(private val mostrar: (FeatureCollection) -> Unit,
                     private val error: (Throwable) -> Unit) {
    private val handler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private var activo = false
    private var cerrado = false
    private var ocupado = false
    private var sesion = 0
    private val tick = Runnable { consultar() }
    fun iniciar() {
        if (cerrado || activo) return
        activo = true; sesion++
        consultar()
    }
    private fun consultar() {
        if (!activo || cerrado) return
        if (ocupado) { handler.postDelayed(tick, 1000); return }
        ocupado = true
        val actual = sesion
        executor.execute {
            val resultado = runCatching {
                val account = checkNotNull(AccountStore.user)
                FeatureCollection.fromJson(AccountStore.api.fetch("/traffic-map",account))
            }
            handler.post {
                ocupado = false
                if (activo && !cerrado && actual == sesion) {
                    resultado.fold(mostrar, error)
                    if (activo && !cerrado) handler.postDelayed(tick, 30000)
                }
            }
        }
    }
    fun detener() { activo = false; sesion++; handler.removeCallbacks(tick) }
    fun cerrar() { detener(); cerrado = true; executor.shutdownNow() }
}

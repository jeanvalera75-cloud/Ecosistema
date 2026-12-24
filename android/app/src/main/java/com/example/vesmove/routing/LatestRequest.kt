package com.example.vesmove.routing

import com.example.vesmove.account.ApiError
import android.os.Handler
import android.os.Looper
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Una instancia por flujo. Iniciar y cancelar desde el hilo principal. */
class LatestRequest {
    private val main = Handler(Looper.getMainLooper())
    private var current: Call? = null

    fun cancel() {
        current?.cancel()
        current = null
    }

    fun <T> send(request: Request, parse: (String) -> T, deliver: (Result<T>) -> Unit) {
        cancel()
        val call = client.newCall(request)
        current = call
        fun finish(result: Result<T>) {
            main.post {
                if (current === call) {
                    current = null
                    deliver(result)
                }
            }
        }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                finish(Result.failure(IOException("No se pudo conectar. Revisa tu conexión y vuelve a intentar.", e)))
            }

            override fun onResponse(call: Call, response: Response) {
                finish(runCatching {
                    response.use {
                        if (it.code == 401) throw ApiError(401, "Vuelve a iniciar sesión.")
                        check(it.isSuccessful) { "Servicio no disponible (HTTP ${it.code}). Inténtalo de nuevo." }
                        parse(checkNotNull(it.body).string())
                    }
                })
            }
        })
    }

    companion object {
        private val client = OkHttpClient.Builder()
            .followRedirects(false)
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(90, TimeUnit.SECONDS)
            .callTimeout(105, TimeUnit.SECONDS)
            .build()

        fun post(url: String, json: String) = Request.Builder().url(url)
            .post(json.toRequestBody("application/json".toMediaType())).build()
    }
}

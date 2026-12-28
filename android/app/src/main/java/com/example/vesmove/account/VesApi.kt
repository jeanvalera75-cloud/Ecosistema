package com.example.vesmove.account

import com.example.vesmove.config.ApiConfig
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.maplibre.android.geometry.LatLng
import java.util.UUID

class ApiError(val status: Int, message: String) : IOException(message)

class Account(val id: String, val email: String, val token: String, val expires: Long) {
    val valid get() = System.currentTimeMillis() / 1000 < expires
    fun json(): JSONObject = JSONObject().put("id", id).put("email", email)
        .put("token", token).put("expires", expires)
    companion object {
        fun parse(json: JSONObject) = Account(UUID.fromString(json.getString("id")).toString(),
            json.getString("email"), json.getString("token"), json.getLong("expires"))
    }
}

enum class Kind(val key: String) { REAL("real"), SIMULATED("simulated") }

data class Place(val name: String, val point: LatLng) {
    fun json(): JSONObject = JSONObject().put("name", name.trim().take(200))
        .put("lat", point.latitude).put("lon", point.longitude)

    companion object {
        fun parse(item: JSONObject) = Place(item.getString("name"), LatLng(item.getDouble("lat"), item.getDouble("lon")))
    }
}

class Journey(val owner: Account, val kind: Kind, val from: Place, val to: Place, val meters: Double,
              val startMs: Long, val id: String = UUID.randomUUID().toString()) {
    fun completed(seconds: Double): JSONObject = JSONObject()
        .put("client_id", id).put("kind", kind.key)
        .put("origin", from.json()).put("destination", to.json())
        .put("distance_m", meters).put("duration_s", seconds.coerceAtLeast(1.0))
        .put("source", "android").put("completed_at", System.currentTimeMillis() / 1000)
}

class VesApi(private val baseUrl: String = ApiConfig.BASE_URL) {
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS).callTimeout(105, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS).build()

    fun request(path: String, account: Account?, body: JSONObject? = null, delete: Boolean = false): Request {
        val builder = Request.Builder().url(baseUrl + path).header("X-VesMove-Client", "android")
        if (account != null) builder.header("Authorization", "Bearer ${account.token}")
        if (body != null) builder.method(if (delete) "DELETE" else "POST",
            body.toString().toRequestBody("application/json".toMediaType()))
        return builder.build()
    }

    // Invocar desde Dispatchers.IO o desde el ejecutor de tráfico.
    fun fetch(path: String, account: Account?, body: JSONObject? = null, delete: Boolean = false): String {
        return client.newCall(request(path, account, body, delete)).execute().use {
            val data = it.body?.string().orEmpty()
            if (!it.isSuccessful) {
                val error = runCatching { JSONObject(data) }.getOrNull()
                val status = if (it.code==403 && error?.optBoolean("pending")==true) 202 else it.code
                throw ApiError(status, error?.optString("detail")?.takeIf { msg -> msg.isNotBlank() }
                    ?: "Servicio no disponible (HTTP ${it.code}).")
            }
            data
        }
    }

    fun signIn(email: String, password: String, register: Boolean): Account {
        val credentials = JSONObject().put("email", email.trim()).put("password", password)
        val url = if (register) "/auth/register" else "/auth/login"
        val result=JSONObject(fetch(url, null, credentials))
        if(result.optBoolean("pending")) throw ApiError(202,result.getString("detail"))
        return Account.parse(result)
    }

    fun history(account: Account, kind: Kind, before: Long? = null): JSONObject {
        val cursor = before?.let { "&before=$it" }.orEmpty()
        return JSONObject(fetch("/history?kind=${kind.key}$cursor", account))
    }
}

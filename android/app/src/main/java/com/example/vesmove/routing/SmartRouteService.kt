package com.example.vesmove.routing

import com.example.vesmove.model.RouteData
import org.maplibre.android.geometry.LatLng
import org.json.JSONObject
import com.example.vesmove.config.ApiConfig

class SmartRouteService : RouteService {
    override fun request(origen: LatLng, destino: LatLng): okhttp3.Request {
        fun punto(p: LatLng) = JSONObject().put("lon", p.longitude).put("lat", p.latitude)
        val body = JSONObject().put("origen", punto(origen)).put("destino", punto(destino))
        return LatestRequest.post("${ApiConfig.BASE_URL}/routes/optimize", body.toString())
    }

    override fun parse(body: String): RouteData {
        val json = JSONObject(body)
        check(!json.isNull("recomendada")) { "No hay ruta experimental con tiempo estimable" }
        val ruta = json.getJSONArray("rutas").getJSONObject(json.getInt("recomendada"))
        val coords = ruta.getJSONObject("geometria").getJSONArray("coordinates")
        val puntos = (0 until coords.length()).map { i ->
            val p = coords.getJSONArray(i)
            LatLng(p.getDouble(1), p.getDouble(0))
        }
        check(puntos.size >= 2) { "Geometría inválida" }
        return RouteData(puntos, ruta.getDouble("distancia_m"), ruta.getDouble("tiempo_estimado_s"),
            if (json.optString("fuente_trafico")=="mapbox") "Mapbox · tráfico actual" else "OSRM · estimación por horario")
    }
}


package com.example.vesmove.routing

import com.example.vesmove.model.RouteData
import org.maplibre.android.geometry.LatLng
import org.json.JSONObject
import com.example.vesmove.config.ApiConfig

class OsrmService : RouteService {
    override fun request(origen: LatLng, destino: LatLng): okhttp3.Request {
        val path = "${origen.longitude},${origen.latitude};${destino.longitude},${destino.latitude}"
        return okhttp3.Request.Builder()
            .url("${ApiConfig.OSRM_URL}/route/v1/driving/$path?overview=full&geometries=geojson")
            .header("User-Agent", "VesMove/1.0 (Android; com.example.vesmove)")
            .build()
    }

    override fun parse(body: String): RouteData {
        val json = JSONObject(body)
        if (json.optString("code") != "Ok") {
            throw Exception(
                "No se encontró una ruta"
            )
        }

        val rutas = json.getJSONArray("routes")

        if (rutas.length() == 0) {
            throw Exception(
                "No hay rutas disponibles"
            )
        }

        val ruta = rutas.getJSONObject(0)

        val distancia = ruta.getDouble("distance")
        val duracion = ruta.getDouble("duration")

        val coordenadas = ruta
            .getJSONObject("geometry")
            .getJSONArray("coordinates")

        val puntos = mutableListOf<LatLng>()

        // Convertir coordenadas de OSRM
        for (i in 0 until coordenadas.length()) {

            val punto = coordenadas.getJSONArray(i)

            puntos.add(
                LatLng(
                    punto.getDouble(1),
                    punto.getDouble(0)
                )
            )
        }

        if (puntos.size < 2) {
            throw Exception("Geometría de ruta inválida")
        }

        // Devolver información de la ruta
        return RouteData(
            puntos = puntos.toList(),
            distanciaMetros = distancia,
            duracionSegundos = duracion
        )
    }
}

package com.example.vesmove.model

import org.json.JSONObject

// 'hasta' incluye el vértice que inicia la siguiente sección.
data class TrafficBand(val from: Int, val to: Int, val source: String, val level: String)

data class RouteTraffic(val bands: List<TrafficBand>, val legend: String) {
    companion object {
        private val sources = setOf("mapbox", "horario", "sin_datos")
        private val levels = setOf("fluido","moderado","congestionado","severo","desconocido")
        val empty = RouteTraffic(emptyList(), "")

        fun read(route: JSONObject, size: Int): RouteTraffic {
            val input = route.optJSONArray("tramos_trafico") ?: return empty
            if (input.length() !in 1 until size) return empty
            var offset = 0
            val bands = mutableListOf<TrafficBand>()
            for (i in 0 until input.length()) {
                val part = input.optJSONObject(i) ?: return empty
                val from = part.optInt("desde", -1)
                val to = part.optInt("hasta", -1)
                val source = part.optString("fuente")
                val level = part.optString("estado")
                if (from != offset || to <= from || to >= size || source !in sources || level !in levels) return empty
                bands.add(TrafficBand(from, to, source, level))
                offset = to
            }
            if (offset != size - 1) return empty
            val rows = mutableListOf<String>()
            fun share(field: String, name: String) {
                val percent = route.optDouble(field, 0.0)
                if (percent > 0 && percent <= 100) rows.add(name + " · " + percent.toString().removeSuffix(".0").replace('.', ',') + " %")
            }
            share("cobertura_mapbox_pct", "Línea continua · Mapbox")
            share("cobertura_horaria_pct", "Línea discontinua · Estimación horaria")
            share("sin_datos_pct", "Gris · Sin datos")
            if (bands.any { it.source != "sin_datos" }) {
                rows.add("Verde · fluido    Naranja · moderado\nRojo · lento    Granate · muy lento")
            }
            return RouteTraffic(bands, rows.joinToString("\n"))
        }
    }
}

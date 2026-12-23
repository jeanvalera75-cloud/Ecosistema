package com.example.vesmove.traffic

import android.graphics.Color
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.FeatureCollection

// Capas separadas: no se modifica la ruta ni el marcador GPS.
class TrafficLayer {
    fun actualizar(style: Style, datos: FeatureCollection) {
        val features = datos.features().orEmpty()
        val colores = mapOf("fluido" to "#16A34A", "moderado" to "#EAB308",
            "congestionado" to "#F97316", "severo" to "#DC2626")
        for ((estado, color) in colores) {
            val id = "vm-traffic-$estado"
            val fc = FeatureCollection.fromFeatures(features.filter {
                it.geometry()?.type() == "LineString" && it.getStringProperty("estado") == estado
            })
            val source = style.getSourceAs<GeoJsonSource>(id)
            if (source != null) source.setGeoJson(fc)
            else {
                style.addSource(GeoJsonSource(id, fc))
                val layer = LineLayer(id, id).withProperties(lineColor(Color.parseColor(color)), lineWidth(4f), lineOpacity(0.85f))
                insertar(style, layer)
            }
        }
        val id = "vm-traffic-signals"
        val puntos = FeatureCollection.fromFeatures(features.filter { it.geometry()?.type() == "Point" && it.getStringProperty("estado") == "semaforo" })
        val source = style.getSourceAs<GeoJsonSource>(id)
        if (source != null) source.setGeoJson(puntos)
        else {
            style.addSource(GeoJsonSource(id, puntos))
            insertar(style, CircleLayer(id, id).withProperties(circleColor(Color.DKGRAY), circleRadius(5f), circleStrokeColor(Color.WHITE), circleStrokeWidth(2f)))
        }
    }
    private fun insertar(style: Style, layer: org.maplibre.android.style.layers.Layer) {
        val debajo = listOf("vesmove-route-layer", "vesmove-gps-arrow-layer").firstOrNull { style.getLayer(it) != null }
        if (debajo != null) style.addLayerBelow(layer, debajo) else style.addLayer(layer)
    }
}

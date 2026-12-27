package com.example.vesmove.map

import android.graphics.Color
import com.example.vesmove.model.TrafficBand
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.LineString
import org.maplibre.geojson.Point

// Una capa por estilo en lugar de una por cada segmento. La base conserva la ruta completa.
internal class RouteTrafficLayer {
    private val active = mutableSetOf<String>()
    private val colors = mapOf("fluido" to "#079061", "moderado" to "#F5A00B",
        "congestionado" to "#EA4940", "severo" to "#991B45", "desconocido" to "#91A1B4")

    fun clear(style: Style) {
        for (id in active) {
            if (style.getLayer(id) != null) style.removeLayer(id)
            if (style.getSource(id) != null) style.removeSource(id)
        }
        active.clear()
    }

    fun show(style: Style, points: List<Point>, bands: List<TrafficBand>, arrow: String) {
        for ((key, group) in bands.groupBy { it.source to it.level }) {
            val (source, level) = key
            val id = "vm-nav-$source-$level"
            val geometry = group.map { band ->
                Feature.fromGeometry(LineString.fromLngLats(points.subList(band.from, band.to + 1)))
            }
            style.addSource(GeoJsonSource(id, FeatureCollection.fromFeatures(geometry)))
            val layer = LineLayer(id, id).withProperties(
                lineColor(Color.parseColor(colors.getValue(level))), lineWidth(6f), lineJoin("round"), lineCap("butt")
            )
            if (source == "horario") layer.setProperties(lineDasharray(arrayOf(1.8f, 1f)))
            if (style.getLayer(arrow) != null) style.addLayerBelow(layer, arrow) else style.addLayer(layer)
            active.add(id)
        }
    }
}

package com.example.vesmove.map

import android.graphics.Bitmap
import android.graphics.Color
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point

private fun LatLng.feature() = Feature.fromGeometry(Point.fromLngLat(longitude, latitude))

fun Style.showPoint(id: String, position: LatLng?, color: Int) {
    val source = getSourceAs<GeoJsonSource>(id)
    if (position == null) {
        if (getLayer(id) != null) removeLayer(id)
        if (source != null) removeSource(id)
        return
    }
    val point = position.feature()
    if (source != null) {
        source.setGeoJson(point)
        return
    }
    addSource(GeoJsonSource(id, point))
    addLayer(CircleLayer(id, id).withProperties(
        circleColor(color), circleRadius(8f), circleStrokeWidth(2f), circleStrokeColor(Color.WHITE)
    ))

}

fun Style.showSignals(positions: List<LatLng>, phases: List<Int>, icons: List<Bitmap>) {
    val id = "vm-signals"
    val data = FeatureCollection.fromFeatures(positions.mapIndexed { i, p ->
        p.feature().apply { addStringProperty("image", "$id-${phases[i]}") }
    })
    val source = getSourceAs<GeoJsonSource>(id)
    if (source != null) {
        source.setGeoJson(data)
        return
    }
    icons.forEachIndexed { i, bitmap -> addImage("$id-$i", bitmap) }
    addSource(GeoJsonSource(id, data))
    addLayer(SymbolLayer(id, id).withProperties(
        iconImage(Expression.get("image")), iconAllowOverlap(true), iconIgnorePlacement(true)
    ))
}

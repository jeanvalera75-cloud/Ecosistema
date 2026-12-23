package com.example.vesmove.map

import android.graphics.Color
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.*
import org.maplibre.android.style.layers.PropertyFactory.*

// Aplicar solo al estilo base, antes de incorporar las capas de tráfico y navegación.
fun Style.applyNightPalette() {
    val ground = Color.rgb(11, 25, 44)
    val road = Color.rgb(76, 138, 175)
    val street = Color.rgb(39, 76, 110)
    for (layer in layers) {
        val id = layer.id.lowercase()
        when (layer) {
            is BackgroundLayer -> layer.setProperties(backgroundColor(ground))
            is FillLayer -> layer.setProperties(fillColor(when {
                "water" in id || "ocean" in id -> Color.rgb(5, 15, 29)
                "park" in id || "grass" in id -> Color.rgb(14, 49, 57)
                "building" in id -> Color.rgb(22, 45, 69)
                else -> ground
            }))
            is LineLayer -> layer.setProperties(lineColor(when {
                "case" in id || "casing" in id -> ground
                "primary" in id || "major" in id || "motorway" in id || "trunk" in id -> road
                else -> street
            }))
            is SymbolLayer -> layer.setProperties(textColor(Color.rgb(219, 235, 249)),
                textHaloColor(ground), textHaloWidth(1.3f))
        }
    }
}

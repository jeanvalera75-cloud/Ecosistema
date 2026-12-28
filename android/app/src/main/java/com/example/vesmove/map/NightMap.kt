package com.example.vesmove.map

import android.content.Context
import android.graphics.Color
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.PropertyFactory.*
import java.time.ZoneId
import java.time.ZonedDateTime

object ThemeMap {
    fun preference(context:Context)=context.getSharedPreferences("map",Context.MODE_PRIVATE)
    fun night(context:Context):Boolean = when(preference(context).getInt("theme",0)) {
        1 -> false
        2 -> true
        else -> ZonedDateTime.now(ZoneId.of("America/Lima")).hour !in 6..18
    }
}

fun Style.palette(night:Boolean) {
    fun color(day:String,dark:String) = Color.parseColor(if(night)dark else day)
    getLayer("sea")?.setProperties(backgroundColor(color("#cce7f6","#10202a")))
    getLayer("calles-lima")?.setProperties(
        rasterBrightnessMax(if(night) .62f else 1f),
        rasterContrast(if(night) .18f else 0f),
        rasterSaturation(if(night) -.32f else 0f)
    )
    getLayer("land")?.setProperties(fillColor(color("#edf1ef","#25303a")),fillOutlineColor(color("#a9c4be","#485665")))
    getLayer("blocks")?.setProperties(fillColor(color("#dce2e4","#303e49")))
    getLayer("street")?.setProperties(lineColor(color("#ffffff","#617180")))
    getLayer("casing")?.setProperties(lineColor(color("#b6c1c5","#30373f")))
    getLayer("avenues")?.setProperties(lineColor(color("#fff2bb","#a6a79c")))
    getLayer("highlight")?.setProperties(lineColor(color("#007d85","#65eddb")))
    if ((getLayer("vesmove-route-layer") as? org.maplibre.android.style.layers.LineLayer)?.lineWidth?.value == 6f)
        getLayer("vesmove-route-layer")?.setProperties(lineColor(color("#1465db","#5be2df")))
}

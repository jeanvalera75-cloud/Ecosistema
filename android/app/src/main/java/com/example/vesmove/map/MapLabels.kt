package com.example.vesmove.map

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View
import androidx.core.graphics.withRotation
import androidx.lifecycle.LifecycleCoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/** Rótulos geográficos en la misma proyección del mapa, sin depender de un servicio de fuentes. */
class MapLabels(context: Context, attrs: AttributeSet) : View(context, attrs) {
    private data class Label(val zoom: Double, val point: LatLng, val angle: Double, val kind: String, val name: String)
    private val density = resources.displayMetrics.density
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        strokeJoin = Paint.Join.ROUND
        strokeWidth = density * 3.5f
    }
    private var labels = emptyList<Label>()
    private val pins = mutableMapOf<String, Label>()
    private val taken = Array(48) { RectF() }
    private val drawn = mutableSetOf<String>()
    private var map: MapLibreMap? = null
    private val move = MapLibreMap.OnCameraMoveListener { postInvalidateOnAnimation() }

    fun bind(ready: MapLibreMap, scope: LifecycleCoroutineScope) {
        map = ready
        ready.addOnCameraMoveListener(move)
        scope.launch {
            labels = withContext(Dispatchers.IO) {
                val json = context.assets.open("map/labels.json").bufferedReader().use { JSONArray(it.readText()) }
                List(json.length()) { i ->
                    val row = json.getJSONArray(i)
                    Label(row.getDouble(0), LatLng(row.getDouble(1), row.getDouble(2)),
                        row.getDouble(3), row.getString(4), row.getString(5))
                }
            }
            invalidate()
        }
    }

    fun unbind() {
        map?.removeOnCameraMoveListener(move)
        map = null
    }

    fun pin(key: String, position: LatLng?, name: String) {
        if (position == null) pins.remove(key)
        else pins[key] = Label(0.0, position, 0.0, "pin", name)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val current = map ?: return
        val camera = current.cameraPosition
        val projection = current.projection
        val bounds = projection.visibleRegion.latLngBounds
        drawn.clear()

        val night=ThemeMap.night(context)
        fun draw(label: Label) {
            if (label.name in drawn || !bounds.contains(label.point)) return
            val point = projection.toScreenLocation(label.point)
            val pinned = label.kind == "pin"
            val x = point.x
            val y = point.y - if (pinned) 23f * density else 0f
            val road = label.kind == "avenue" || label.kind == "street"
            val angle = if (road) ((label.angle - camera.bearing + 810) % 180 - 90).toFloat() else 0f
            ink.textSize = density * when (label.kind) {
                "pin" -> 13f
                "street" -> 10.5f
                else -> 11.5f
            }
            ink.isFakeBoldText = pinned
            val name = if (label.name.length > 34) label.name.take(32) + "…" else label.name
            val half = ink.measureText(name) / 2f
            val radians = Math.toRadians(angle.toDouble())
            val dx = half * abs(cos(radians)).toFloat() + 9 * density
            val dy = half * abs(sin(radians)).toFloat() + 12 * density
            val rect = taken[drawn.size]
            rect.set(x - dx, y - dy, x + dx, y + dy)
            if (!pinned && (rect.left < 0 || rect.top < 0 || rect.right > width || rect.bottom > height)) return
            for (i in 0 until drawn.size) if (RectF.intersects(taken[i], rect)) return
            drawn.add(label.name)
            val baseline = y - (ink.descent() + ink.ascent()) * .5f
            canvas.withRotation(angle, x, y) {
                ink.style = Paint.Style.STROKE
                ink.color = if(night) Color.rgb(9, 25, 41) else Color.WHITE
                canvas.drawText(name, x, baseline, ink)
                ink.style = Paint.Style.FILL
                ink.color = if(!night) when(label.kind){
                    "park" -> Color.rgb(19,111,86)
                    "hospital" -> Color.rgb(163,46,60)
                    "pin" -> Color.rgb(0,80,96)
                    else -> Color.rgb(49,68,86)
                } else when (label.kind) {
                    "pin" -> Color.WHITE
                    "avenue" -> Color.rgb(213, 230, 249)
                    "street" -> Color.rgb(152, 181, 211)
                    "park" -> Color.rgb(115, 207, 184)
                    "hospital" -> Color.rgb(255, 175, 180)
                    else -> Color.rgb(171, 197, 232)
                }
                canvas.drawText(name, x, baseline, ink)
            }
        }

        pins.values.forEach(::draw)
        if (camera.zoom < 13) return // El mapa metropolitano ya incluye etiquetas.
        for (label in labels) {
            if (label.zoom > camera.zoom || drawn.size >= taken.size) break
            draw(label)
        }
    }
}

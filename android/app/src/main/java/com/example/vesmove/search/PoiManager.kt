package com.example.vesmove.search

import android.content.Context
import android.util.Log
import com.example.vesmove.model.SearchResult
import org.json.JSONArray
import org.maplibre.android.geometry.LatLng

/** Catálogo local de establecimientos OSM. No requiere conexión. */
class PoiManager(private val context: Context) {
    private data class Poi(val resultado: SearchResult, val alias: List<String>)
    private val catalogo by lazy {
        try {
            val datos = JSONArray(context.assets.open("vesmove_establecimientos.json").bufferedReader().use { it.readText() })
            (0 until datos.length()).map { i ->
                val r = datos.getJSONArray(i)
                val nombres = r.getJSONArray(5)
                val alias = (0 until nombres.length()).flatMap { nombres.getString(it).split(';') }
                Poi(SearchResult(r.getString(0), "${r.getString(3)} · ${r.getString(4)} · OSM", LatLng(r.getDouble(1), r.getDouble(2))), alias)
            }
        } catch (e: Exception) {
            Log.e("VesMoveSearch", "Error leyendo establecimientos", e)
            emptyList<Poi>()
        }
    }
    fun buscar(consultas: List<String>, puntuar: (String, String) -> Int?): List<Pair<Int, SearchResult>> =
        catalogo.mapNotNull { poi ->
            val score = consultas.flatMap { q ->
                (listOf(poi.resultado.nombre) + poi.alias).mapNotNull { nombre -> puntuar(q, nombre) }
            }.minOrNull() ?: return@mapNotNull null
            score to poi.resultado
        }
}

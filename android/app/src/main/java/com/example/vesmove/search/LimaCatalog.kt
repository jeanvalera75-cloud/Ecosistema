package com.example.vesmove.search

import com.example.vesmove.model.SearchResult
import java.text.Normalizer
import java.util.Locale
import org.json.JSONObject
import org.maplibre.android.geometry.LatLng

/** Capital distrital como referencia de ruta. El polígono se usa solo para explorar. */
class District(val code: String, val name: String, val center: LatLng,
               val outline: List<LatLng>, val aliases: List<String>) {
    val terms = (listOf(name) + aliases).map(::normalizePlace)
    fun result() = SearchResult(name, "Distrito de Lima · punto de referencia", center, this)
}

fun normalizePlace(text: String): String = Normalizer.normalize(text.lowercase(Locale.ROOT), Normalizer.Form.NFD)
    .replace(Regex("\\p{M}+"), "").replace(Regex("[^a-z0-9]+"), " ").trim()
    .replace(Regex("^(av|avenida|calle|jr|jiron|pasaje|psje) +"), "")

object LimaCatalog {
    const val WEST = -77.35
    const val EAST = -76.5
    const val SOUTH = -12.6
    const val NORTH = -11.5
    fun inArea(lat: Double, lon: Double) = lat in SOUTH..NORTH && lon in WEST..EAST

    fun parse(text: String): List<District> {
        val rows = JSONObject(text).getJSONArray("features")
        return List(rows.length()) { index ->
            val row = rows.getJSONObject(index)
            val p = row.getJSONObject("properties")
            val ring = row.getJSONObject("geometry").getJSONArray("coordinates").getJSONArray(0)
            val alias = p.getJSONArray("alias")
            District(p.getString("IDDIST"), p.getString("NOMBDIST"),
                LatLng(p.getDouble("lat"), p.getDouble("lon")),
                List(ring.length()) { i ->
                    val xy = ring.getJSONArray(i)
                    LatLng(xy.getDouble(1), xy.getDouble(0))
                }, List(alias.length()) { alias.getString(it) })
        }.sortedBy { it.terms.first() }
    }

    fun districts(rows: List<District>, text: String): List<Pair<Int, SearchResult>> {
        if (Regex("^(av(?:enida)?\\.?|calle|jr\\.?|jir[oó]n)\\s", RegexOption.IGNORE_CASE).containsMatchIn(text)) return emptyList()
        val term = normalizePlace(text).removePrefix("distrito de ").removeSuffix(" peru")
        val q = if (term=="cercado de lima" || term=="centro de lima") term else term.removeSuffix(" lima")
        if (q.length < 2) return emptyList()
        return rows.mapNotNull { d ->
            when {
                q in d.terms -> -4
                d.terms.any { it.startsWith(q) } -> -2
                d.terms.first().contains(q) -> 1
                else -> return@mapNotNull null
            } to d.result()
        }.sortedBy { it.first }
    }

    fun parsePhoton(json:String): List<Pair<Int,SearchResult>> {
        val rows=JSONObject(json).getJSONArray("features")
        return (0 until rows.length()).mapNotNull { i ->
            val row=rows.getJSONObject(i)
            val geometry=row.optJSONObject("geometry") ?: return@mapNotNull null
            if(geometry.optString("type")!="Point") return@mapNotNull null
            val coords=geometry.optJSONArray("coordinates") ?: return@mapNotNull null
            val lat=coords.optDouble(1)
            val lon=coords.optDouble(0)
            if(!inArea(lat,lon)) return@mapNotNull null
            val p=row.optJSONObject("properties") ?: return@mapNotNull null
            val street=listOf("street","housenumber").map { p.optString(it) }.joinToString(" ").trim()
            val name=p.optString("name").ifBlank { street }
            if(name.isBlank()) return@mapNotNull null
            val area=(listOf(street)+listOf("district","locality","city").map { p.optString(it) })
                .filter { it.isNotBlank() && it != name }.distinct().joinToString(", ")
            0 to SearchResult(name,area.ifBlank { "Lima · OpenStreetMap" },LatLng(lat,lon))
        }
    }
}

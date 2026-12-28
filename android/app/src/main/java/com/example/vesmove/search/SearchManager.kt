package com.example.vesmove.search

import android.content.Context
import android.location.Geocoder
import android.os.Handler
import android.os.Looper
import com.example.vesmove.model.SearchResult
import org.maplibre.android.geometry.LatLng
import java.util.concurrent.Executors
import java.util.concurrent.Future
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.util.Locale
import org.json.JSONArray
import kotlin.math.*

class SearchManager(context: Context) {
    private val sharedClient=okhttp3.OkHttpClient.Builder().followRedirects(false).callTimeout(4,java.util.concurrent.TimeUnit.SECONDS).build()
    private val contexto = context.applicationContext
    private val poiManager = PoiManager(contexto)
    private val ejecutor = Executors.newFixedThreadPool(2)
    private val handler = Handler(Looper.getMainLooper())
    private var solicitudActual = 0L
    private var tarea: Future<*>? = null
    private var cerrado = false
    private fun normalizar(s: String) = normalizePlace(s)
    private val districts by lazy {
        contexto.assets.open("distritos-lima.geojson").bufferedReader().use { LimaCatalog.parse(it.readText()) }
    }
    fun listDistricts(callback:(List<District>)->Unit) {
        ejecutor.submit {
            val data = districts
            handler.post { if (!cerrado) callback(data) }
        }
    }
    private fun photon(text:String):List<Pair<Int,SearchResult>> {
        val url = "https://photon.komoot.io/api/".toHttpUrl().newBuilder()
            .addQueryParameter("q", text).addQueryParameter("limit","8")
            .addQueryParameter("bbox",with(LimaCatalog) { "$WEST,$SOUTH,$EAST,$NORTH" }).build()
        val req=okhttp3.Request.Builder().url(url).header("User-Agent","VesMove/2.2 (Android)").build()
        return sharedClient.newCall(req).execute().use { response ->
            if (!response.isSuccessful) emptyList() else LimaCatalog.parsePhoton(response.body?.string() ?: "{}")
        }
    }
    private val calles by lazy {
        try {
            val a = JSONArray(contexto.assets.open("vesmove_calles.json").bufferedReader().use { it.readText() })
            (0 until a.length()).map { i -> a.getJSONArray(i).let { r ->
                SearchResult(r.getString(0), "Villa El Salvador · vía OSM (punto aproximado)", LatLng(r.getDouble(1), r.getDouble(2)))
            } }
        } catch (e: Exception) {
            android.util.Log.e("VesMoveSearch", "No se pudo leer el índice local", e)
            emptyList<SearchResult>()
        }
    }
    private fun distancia(a: String, b: String): Int {
        var fila = IntArray(b.length + 1) { it }
        for (i in a.indices) {
            val nueva = IntArray(b.length + 1); nueva[0] = i + 1
            for (j in b.indices) nueva[j+1] = minOf(nueva[j]+1, fila[j+1]+1, fila[j]+if(a[i]==b[j]) 0 else 1)
            fila = nueva
        }
        return fila.last()
    }
    private fun puntuacion(q: String, nombre: String): Int? {
        val n = normalizar(nombre)
        if (q.isBlank() || n.isBlank()) return null
        if (q == n) return 0
        if (n.startsWith(q)) return 1
        val palabras = n.split(' ')
        var errores = 0
        for (t in q.split(' ')) {
            if (palabras.any { it.startsWith(t) }) continue
            if (t.length < 4 || t.any { it.isDigit() }) return null
            val d = palabras.minOf { distancia(t,it) }
            if (d > if(t.length >= 8) 2 else 1) return null
            errores += d
        }
        return 2 + errores * 3
    }
    // Alias de establecimientos: no se inventan coordenadas.
    private val alias = mapOf(
        "untels" to "Universidad Nacional Tecnológica de Lima Sur",
        "utp" to "Universidad Tecnológica del Perú",
        "hospital ves" to "Hospital de Emergencias Villa El Salvador"
    )
    private fun metros(a: LatLng,b: LatLng): Double = hypot((a.latitude-b.latitude)*111320, (a.longitude-b.longitude)*108800)
    fun invalidar() { solicitudActual++; tarea?.cancel(true); tarea = null }
    fun buscar(texto: String, confirmar: Boolean, onSuccess: (List<SearchResult>) -> Unit, onError: (String) -> Unit) {
        if (cerrado) return
        invalidar()
        val id = solicitudActual
        val consulta = texto.trim()
        val original = normalizar(consulta)
        val expandida = alias[original] ?: consulta
        val q = normalizar(expandida)
        if (q.length < 2) { onSuccess(emptyList()); return }
        tarea = ejecutor.submit {
            try {
                val zonas = LimaCatalog.districts(districts, consulta)
                if (zonas.firstOrNull()?.first == -4) {
                    handler.post { if(!cerrado && id==solicitudActual) onSuccess(zonas.map { it.second }) }
                    return@submit
                }
                val establecimientos = poiManager.buscar(listOf(original, q).distinct(), ::puntuacion)
                val locales = (zonas + establecimientos + calles.mapNotNull { r -> puntuacion(q,r.nombre)?.let { it to r } })
                    .sortedBy { it.first }
                fun combinar(remotos: List<Pair<Int,SearchResult>>): List<SearchResult> {
                    val salida = mutableListOf<SearchResult>()
                    for ((_,r) in (locales + remotos).sortedBy { it.first }) {
                        if (salida.any { normalizar(it.nombre)==normalizar(r.nombre) && metros(it.posicion,r.posicion)<350 }) continue
                        salida.add(r)
                        if (salida.size >= 40) break
                    }
                    return salida
                }
                val inicial = combinar(emptyList())
                if (inicial.isNotEmpty()) handler.post { if (!cerrado && id == solicitudActual) onSuccess(inicial) }
                if (Thread.currentThread().isInterrupted) return@submit
                // Una coincidencia exacta de establecimiento no depende de Geocoder.
                if (!confirmar && establecimientos.any { it.first == 0 }) return@submit
                // La sugerencia nativa se limita a la ventana de Lima. La búsqueda explícita
                // también puede resolver direcciones mediante Photon, igual que en la web.
                val externos = mutableListOf<Pair<Int,SearchResult>>()
                if (confirmar) {
                    externos += runCatching { photon(expandida) }.getOrDefault(emptyList())
                    if (Thread.currentThread().isInterrupted) return@submit
                    if (externos.isNotEmpty()) handler.post {
                        if (!cerrado && id == solicitudActual) onSuccess(combinar(externos))
                    }
                }
                @Suppress("DEPRECATION")
                val remotos = runCatching {
                    if(!Geocoder.isPresent()) return@runCatching null
                    val suffix=if (q.endsWith(" lima")) ", Perú" else ", Lima, Perú"
                    Geocoder(contexto, Locale.forLanguageTag("es-PE")).getFromLocationName(
                        expandida + suffix, 12, LimaCatalog.SOUTH, LimaCatalog.WEST, LimaCatalog.NORTH, LimaCatalog.EAST
                    )
                }.getOrNull()
                if (Thread.currentThread().isInterrupted) return@submit
                val direcciones = remotos.orEmpty().mapNotNull { a ->
                    if (!a.hasLatitude() || !a.hasLongitude() || !LimaCatalog.inArea(a.latitude,a.longitude)) return@mapNotNull null
                    val direccion = a.getAddressLine(0).orEmpty()
                    val title = listOfNotNull(a.premises, a.featureName, a.thoroughfare, direccion.substringBefore(','))
                        .firstOrNull { it.isNotBlank() && it.any(Char::isLetter) } ?: return@mapNotNull null
                    val detalle = listOfNotNull(a.thoroughfare,a.subLocality,a.locality).distinct().joinToString(", ")
                    val score = puntuacion(q,title) ?: puntuacion(q,"$title $direccion $detalle") ?: 3
                    score to SearchResult(title, direccion.ifBlank { detalle.ifBlank { "Lima, Perú" } }, LatLng(a.latitude,a.longitude))
                }
                val resultados = combinar(externos + direcciones)
                handler.post { if (!cerrado && id == solicitudActual) {
                    if (resultados.isEmpty() && remotos == null) onError("Pulsa Buscar para consultar más lugares en Lima o elige el punto en el mapa.")
                    else onSuccess(resultados)
                } }
            } catch (e: Exception) {
                android.util.Log.e("VesMoveSearch", "Error de búsqueda", e)
                handler.post { if (!cerrado && id == solicitudActual) onError("Error de búsqueda: ${e.javaClass.simpleName}") }
            }
        }
    }
    fun cerrar() { cerrado = true; invalidar(); ejecutor.shutdownNow(); handler.removeCallbacksAndMessages(null) }
}

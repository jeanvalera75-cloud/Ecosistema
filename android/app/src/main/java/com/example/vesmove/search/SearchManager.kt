package com.example.vesmove.search

import android.content.Context
import android.location.Geocoder
import android.os.Handler
import android.os.Looper
import com.example.vesmove.model.SearchResult
import org.maplibre.android.geometry.LatLng
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.text.Normalizer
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
    private fun normalizar(s: String) = Normalizer.normalize(s.lowercase(Locale.ROOT), Normalizer.Form.NFD)
        .replace(Regex("\\p{M}+"), "").replace(Regex("[^a-z0-9]+"), " ").trim()
        .replace(Regex("^(av|avenida|calle|jr|jiron|pasaje|psje) +"), "")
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
    fun buscar(texto: String, onSuccess: (List<SearchResult>) -> Unit, onError: (String) -> Unit) {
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
                val establecimientos = poiManager.buscar(listOf(original, q).distinct(), ::puntuacion)
                val locales = (establecimientos + calles.mapNotNull { r -> puntuacion(q,r.nombre)?.let { it to r } })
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
                if (establecimientos.any { it.first == 0 }) return@submit
                // Consultar nombre oficial y sigla; conservar únicamente coincidencias.
                @Suppress("DEPRECATION")
                fun consultar(nombre: String) = runCatching {
                    Geocoder(contexto).getFromLocationName(
                        "$nombre, Villa El Salvador, Lima, Perú", 30,
                        -12.30, -77.02, -12.15, -76.85
                    ).orEmpty()
                }.getOrNull()
                val shared=runCatching {
                    val uri="/places?q="+android.net.Uri.encode(expandida)
                    val req=com.example.vesmove.account.AccountStore.api.request(uri,null)
                    val rows=sharedClient.newCall(req).execute().use { JSONArray(it.body?.string()?:"[]") }
                    List(rows.length()){i->
                        val row=rows.getJSONObject(i)
                        1 to SearchResult(row.getString("name"),"Villa El Salvador · VesMove",
                            LatLng(row.getDouble("lat"),row.getDouble("lon")))
                    }
                }.getOrDefault(emptyList())
                if(shared.isNotEmpty()) {
                    val index=combinar(shared)
                    handler.post { if(!cerrado && id==solicitudActual)onSuccess(index) }
                    return@submit
                }
                val consultas = listOf(expandida, consulta).distinct()
                val respuestas = consultas.map { consultar(it) }
                val remotos = if (respuestas.all { it == null }) null else respuestas.filterNotNull().flatten()
                val externos = remotos.orEmpty().mapNotNull { a ->
                    if (!a.hasLatitude() || !a.hasLongitude() || a.latitude !in -12.30..-12.15 || a.longitude !in -77.02..-76.85) return@mapNotNull null
                    val direccion = a.getAddressLine(0).orEmpty()
                    val zona = normalizar(listOfNotNull(a.locality,a.subLocality,a.subAdminArea,direccion).joinToString(" "))
                    if (!zona.contains("villa el salvador")) return@mapNotNull null
                    val candidatos = listOfNotNull(a.featureName, a.premises, a.thoroughfare, direccion.substringBefore(','))
                    val nombre = candidatos.filter { it.isNotBlank() }.mapNotNull candidato@ { n ->
                        val score = if (original in alias) {
                            val norm = normalizar(n)
                            if (norm == original || norm == q || norm.startsWith("$q ") || norm.startsWith("$original ")) 0 else return@candidato null
                        } else puntuacion(q,n) ?: return@candidato null
                        score to n
                    }.minByOrNull { it.first } ?: return@mapNotNull null
                    nombre.first to SearchResult(alias[original] ?: nombre.second, direccion.ifBlank { "Villa El Salvador · Geocoder" }, LatLng(a.latitude,a.longitude))
                }
                val resultados = combinar(externos)
                handler.post { if (!cerrado && id == solicitudActual) {
                    if (resultados.isEmpty() && remotos == null) onError("Buscador externo no disponible; sin coincidencias locales")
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

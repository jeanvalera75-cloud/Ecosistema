package com.example.vesmove.map

import android.animation.ValueAnimator
import android.view.animation.LinearInterpolator
import android.content.Context
import android.os.Bundle
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.module.http.HttpRequestUtil
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.Property
import org.maplibre.android.style.layers.PropertyFactory
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.LineString
import org.maplibre.geojson.Point
import android.view.Gravity
// Gestión visual del mapa. Invocar desde el hilo principal.
class MapManager(private val context: Context, private val mapView: MapView, private val labels: MapLabels,
                 private val scope: androidx.lifecycle.LifecycleCoroutineScope) {
    companion object {
        // Cliente exclusivo para el mapa. No comparte los encabezados de sesión de VesMove.
        private val tiles by lazy {
            okhttp3.OkHttpClient.Builder().addInterceptor { chain ->
                val req=chain.request()
                val ua="VesMove/2.2 (Android; +https://vesmove-ecosistema.onrender.com/)"
                chain.proceed(if(req.url.host=="tile.openstreetmap.org")
                    req.newBuilder().header("User-Agent",ua).build() else req)
            }.build()
        }
    }
    private val routeTraffic = RouteTrafficLayer()
    private val trafficLayer = com.example.vesmove.traffic.TrafficLayer()
    fun mostrarTrafico(datos: org.maplibre.geojson.FeatureCollection) {
        if (!destruido) mapa?.getStyle { style ->
            if (!destruido) trafficLayer.actualizar(style, datos)
        }
    }
    private val virtualSignals = mutableListOf<LatLng>()
    private val iconosSemaforo by lazy { (0..2).map { iconoSemaforoVirtual(it) } }
    private val fasesVirtuales = mutableListOf<Int>()
    private fun iconoSemaforoVirtual(fase: Int): Bitmap {
        val bitmap = Bitmap.createBitmap(40, 72, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = Color.WHITE
        canvas.drawRoundRect(3f, 1f, 37f, 71f, 9f, 9f, paint)
        paint.color = Color.rgb(30, 41, 59)
        canvas.drawRoundRect(6f, 4f, 34f, 68f, 7f, 7f, paint)
        listOf(Color.RED, Color.YELLOW, Color.GREEN).forEachIndexed { i, c ->
            paint.color = if (i == fase) c else Color.rgb(65, 65, 65)
            canvas.drawCircle(20f, 16f + i * 20f, 8f, paint)
        }
        return bitmap
    }
    fun agregarSemaforoVirtual(p: LatLng) {
        virtualSignals.add(p)
        fasesVirtuales.add(0)
        dibujarSemaforos()
    }

    private fun dibujarSemaforos() {
        mapa?.style?.showSignals(virtualSignals, fasesVirtuales, iconosSemaforo)
    }

    fun actualizarSemaforosVirtuales(datos: org.json.JSONArray, t: Double) {
        var changed = false
        virtualSignals.forEachIndexed { i, _ ->
            val s = datos.optJSONObject(i) ?: return@forEachIndexed
            val r = s.getInt("rojo"); val g = s.getInt("verde"); val y = s.getInt("amarillo")
            val fase = t % (r+g+y)
            val indice = if (fase < r) 0 else if (fase < r+g) 2 else 1
            if (fasesVirtuales[i] != indice) {
                changed = true
                fasesVirtuales[i] = indice
            }
        }
        if (changed) dibujarSemaforos()
    }

    fun limpiarSemaforosVirtuales() {
        virtualSignals.clear()
        fasesVirtuales.clear()
        dibujarSemaforos()
    }
    private val vehiculoId = "vm-virtual-vehicle"
    private var posicionVehiculo: LatLng? = null
    private var rumboVehiculo = 0f

    // Icono vectorial dibujado una sola vez por estilo, visto desde arriba.
    private fun iconoVehiculo(detenido: Boolean): Bitmap {
        val bitmap = Bitmap.createBitmap(48, 64, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = Color.rgb(16, 24, 39)
        for (x in listOf(5f, 35f)) for (y in listOf(12f, 43f)) {
            canvas.drawRoundRect(x, y, x + 8f, y + 12f, 3f, 3f, paint)
        }
        paint.color = Color.WHITE
        canvas.drawRoundRect(9f, 3f, 39f, 61f, 10f, 10f, paint)
        paint.color = if (detenido) Color.rgb(239, 68, 68) else Color.rgb(84, 224, 223)
        canvas.drawRoundRect(11f, 5f, 37f, 59f, 9f, 9f, paint)
        paint.color = Color.rgb(23, 70, 92)
        canvas.drawRoundRect(14f, 15f, 34f, 25f, 3f, 3f, paint)
        canvas.drawRoundRect(14f, 39f, 34f, 47f, 3f, 3f, paint)
        paint.color = Color.WHITE
        canvas.drawRoundRect(13f, 7f, 19f, 11f, 2f, 2f, paint)
        canvas.drawRoundRect(29f, 7f, 35f, 11f, 2f, 2f, paint)
        paint.color = Color.rgb(153, 27, 27)
        canvas.drawRoundRect(13f, 53f, 19f, 57f, 2f, 2f, paint)
        canvas.drawRoundRect(29f, 53f, 35f, 57f, 2f, 2f, paint)
        return bitmap
    }

    fun mostrarVehiculoVirtual(p: LatLng, detenido: Boolean = false) {
        posicionVehiculo?.let { anterior ->
            val resultado = FloatArray(2)
            android.location.Location.distanceBetween(anterior.latitude, anterior.longitude,
                p.latitude, p.longitude, resultado)
            if (resultado[0] >= 0.15f) rumboVehiculo = resultado[1]
        }
        posicionVehiculo = p
        mapa?.getStyle { style ->
            val punto = Feature.fromGeometry(Point.fromLngLat(p.longitude, p.latitude))
            val imagen = if (detenido) "$vehiculoId-stop" else "$vehiculoId-move"
            val source = style.getSourceAs<GeoJsonSource>(vehiculoId)
            if (source == null) {
                style.addImage("$vehiculoId-move", iconoVehiculo(false))
                style.addImage("$vehiculoId-stop", iconoVehiculo(true))
                style.addSource(GeoJsonSource(vehiculoId, punto))
                style.addLayer(SymbolLayer(vehiculoId, vehiculoId).withProperties(
                    PropertyFactory.iconImage(imagen), PropertyFactory.iconSize(0.8f),
                    PropertyFactory.iconAllowOverlap(true), PropertyFactory.iconIgnorePlacement(true),
                    PropertyFactory.iconRotationAlignment(Property.ICON_ROTATION_ALIGNMENT_MAP),
                    PropertyFactory.iconPitchAlignment(Property.ICON_PITCH_ALIGNMENT_VIEWPORT),
                    PropertyFactory.iconRotate(rumboVehiculo)))
            } else {
                source.setGeoJson(punto)
                style.getLayerAs<SymbolLayer>(vehiculoId)?.setProperties(
                    PropertyFactory.iconImage(imagen), PropertyFactory.iconRotate(rumboVehiculo))
            }
        }
    }
    fun fleet(points:List<LatLng>) {
        val id="vm-fleet"
        val style=mapa?.style ?: return
        val features=org.maplibre.geojson.FeatureCollection.fromFeatures(points.map {
            Feature.fromGeometry(Point.fromLngLat(it.longitude,it.latitude))
        })
        val source=style.getSourceAs<GeoJsonSource>(id)
        if(source!=null)source.setGeoJson(features)
        else if(points.isNotEmpty()) {
            style.addImage("vm-fleet-icon",iconoVehiculo(false))
            style.addSource(GeoJsonSource(id,features))
            style.addLayer(SymbolLayer(id,id).withProperties(PropertyFactory.iconImage("vm-fleet-icon"),
               PropertyFactory.iconSize(.65f),PropertyFactory.iconAllowOverlap(true)))
        }
    }
    fun quitarVehiculoVirtual() {
        fleet(emptyList())
        posicionVehiculo = null
        rumboVehiculo = 0f
        mapa?.getStyle { style ->
            if (style.getLayer(vehiculoId) != null) style.removeLayer(vehiculoId)
            if (style.getSource(vehiculoId) != null) style.removeSource(vehiculoId)
        }
    }
    private var mapa: MapLibreMap? = null
    private var modoNavegacion = false
    private var rumboGPS = 0.0
    private var posicionVisual: LatLng? = null
    private val FLECHA_SOURCE = "vesmove-gps-arrow-source"
    private val FLECHA_LAYER = "vesmove-gps-arrow-layer"
    private val FLECHA_IMAGE = "vesmove-gps-arrow-image"

    fun actualizarDireccion(direccion: Double) {
        if (!direccion.isFinite()) return
        rumboGPS = ((direccion % 360.0) + 360.0) % 360.0
        if (modoNavegacion) mapa?.getStyle { style ->
            style.getLayerAs<SymbolLayer>(FLECHA_LAYER)?.setProperties(
                PropertyFactory.iconRotate(rumboGPS.toFloat())
            )
        }
    }

    private fun mostrarFlecha(posicion: LatLng) {
        mapa?.getStyle { style ->
            val punto = Feature.fromGeometry(Point.fromLngLat(posicion.longitude, posicion.latitude))
            val existente = style.getSourceAs<GeoJsonSource>(FLECHA_SOURCE)
            if (existente != null) {
                existente.setGeoJson(punto)
                return@getStyle
            }
            val bitmap = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            val flecha = android.graphics.Path().apply {
                moveTo(32f, 6f); lineTo(9f, 56f)
                lineTo(32f, 44f); lineTo(55f, 56f); close()
            }
            val pintura = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.WHITE
                this.style = Paint.Style.FILL_AND_STROKE
                strokeWidth = 5f
                strokeJoin = Paint.Join.ROUND
            }
            canvas.drawPath(flecha, pintura)
            pintura.color = Color.rgb(33, 150, 243)
            pintura.style = Paint.Style.FILL
            canvas.drawPath(flecha, pintura)
            style.addImage(FLECHA_IMAGE, bitmap)
            style.addSource(GeoJsonSource(FLECHA_SOURCE, punto))
            style.addLayer(SymbolLayer(FLECHA_LAYER, FLECHA_SOURCE).withProperties(
                PropertyFactory.iconImage(FLECHA_IMAGE),
                PropertyFactory.iconAllowOverlap(true),
                PropertyFactory.iconIgnorePlacement(true),
                PropertyFactory.iconRotationAlignment(Property.ICON_ROTATION_ALIGNMENT_MAP),
                PropertyFactory.iconPitchAlignment(Property.ICON_PITCH_ALIGNMENT_VIEWPORT),
                PropertyFactory.iconRotate(rumboGPS.toFloat())
            ))
        }
    }

    private fun quitarFlecha() {
        mapa?.getStyle { style ->
            if (style.getLayer(FLECHA_LAYER) != null) style.removeLayer(FLECHA_LAYER)
            if (style.getSource(FLECHA_SOURCE) != null) style.removeSource(FLECHA_SOURCE)
            style.removeImage(FLECHA_IMAGE)
        }
    }

    private fun colocarGPS(posicion: LatLng) {
        posicionVisual = posicion
        if (modoNavegacion) mostrarFlecha(posicion)
        else mapa?.style?.showPoint("vm-gps", posicion, Color.rgb(33, 150, 243))
    }
    private var animacionGPS: ValueAnimator? = null
    private var ultimaPosicionGPS: LatLng? = null
    private var pausado = false
    private val duracionAnimacionGPS = 700L
    private val ROUTE_SOURCE_ID = "vesmove-route-source"
    private val ROUTE_LAYER_ID = "vesmove-route-layer"
    private var destruido = false
    val listo: Boolean get() = mapa != null && !destruido

    fun iniciar(savedInstanceState: Bundle?, onReady: () -> Unit) {
        HttpRequestUtil.setOkHttpClient(tiles)
        mapView.onCreate(savedInstanceState)
        mapView.getMapAsync { map ->
            if (!destruido) {
                map.prefetchZoomDelta = 0
                map.setTileCacheEnabled(true)
                map.setStyle("asset://map/style.json") {
                    if (!destruido) {
                        mapa = map
                        it.palette(ThemeMap.night(context))
                        labels.bind(map, scope)
                        // CONFIGURACIÓN DE LA BRÚJULA
                        val densidad = context.resources.displayMetrics.density

                        map.uiSettings.apply {

                            isCompassEnabled = false

                            // Mostrar la brújula permanentemente.
                            setCompassFadeFacingNorth(false)

                            // Posición superior derecha.
                            compassGravity = Gravity.TOP or Gravity.END

                            // Márgenes de la brújula.
                            setCompassMargins(
                                0,
                                (120 * densidad).toInt(),
                                (16 * densidad).toInt(),
                                0
                            )
                        }

                        if (savedInstanceState == null) map.cameraPosition = CameraPosition.Builder()
                            .target(LatLng(-12.062, -77.015))
                            .zoom(10.0)
                            .build()

                        onReady()
                    }
                }
            }
        }
    }

    fun destacarCorredor(visible: Boolean) {
        val visibility = if (visible) Property.VISIBLE else Property.NONE
        val style = mapa?.style ?: return
        listOf("glow", "highlight").forEach { key ->
            style.getLayer(key)?.setProperties(PropertyFactory.visibility(visibility))
        }
    }

    fun distrito(d: com.example.vesmove.search.District?, encuadrar:Boolean = true) {
        val map = mapa ?: return
        val style = map.style ?: return
        val layer = "vm-distrito"
        val source = "vm-distrito-geometria"
        if (style.getLayer(layer) != null) style.removeLayer(layer)
        if (style.getSource(source) != null) style.removeSource(source)
        if (d == null) return
        val line = LineString.fromLngLats(d.outline.map { Point.fromLngLat(it.longitude, it.latitude) })
        style.addSource(GeoJsonSource(source, line))
        style.addLayer(LineLayer(layer, source).withProperties(
            PropertyFactory.lineColor(Color.rgb(37, 99, 235)), PropertyFactory.lineWidth(3.5f),
            PropertyFactory.lineJoin(Property.LINE_JOIN_ROUND)
        ))
        if (encuadrar) {
            val bounds=LatLngBounds.Builder()
            d.outline.forEach { bounds.include(it) }
            val margin = (context.resources.displayMetrics.density*24).toInt()
            val top = (mapView.height * .4f).toInt()
            val bottom = (mapView.height * .16f).toInt()
            map.animateCamera(CameraUpdateFactory.newLatLngBounds(bounds.build(), margin, top, margin, bottom), 750)
        }
    }

    fun puntoCentral(): LatLng? = mapa?.cameraPosition?.target
    fun marcarOrigen(posicion: LatLng?) {
        labels.pin("origin", posicion, "Origen")
        mapa?.style?.showPoint("vm-origin", posicion, Color.rgb(0, 130, 90))
    }

    fun quitarDestino() {
        labels.pin("destination", null, "")
        mapa?.style?.showPoint("vm-destination", null, Color.RED)
    }

    fun mostrarDestino(posicion: LatLng, nombre: String, centrar: Boolean = true) {
        val map = mapa ?: return
        labels.pin("destination", posicion, nombre)
        map.style?.showPoint("vm-destination", posicion, Color.RED)
        if (centrar) map.animateCamera(CameraUpdateFactory.newLatLngZoom(posicion, 16.0), 1200)
    }

    fun camaraNavegacion(posicion: LatLng, direccion: Double) {
        val camara = CameraPosition.Builder().target(posicion)
            .zoom(18.0).tilt(45.0).bearing(direccion).build()
        mapa?.animateCamera(CameraUpdateFactory.newCameraPosition(camara), 700)
    }

    fun restaurarCamara(posicion: LatLng) {
        val camara = CameraPosition.Builder().target(posicion)
            .zoom(15.0).tilt(0.0).bearing(0.0).build()
        mapa?.animateCamera(CameraUpdateFactory.newCameraPosition(camara), 800)
    }

    fun limpiarRuta() {

        mapa?.getStyle { style ->

            routeTraffic.clear(style)
            if (style.getLayer(ROUTE_LAYER_ID) != null) {
                style.removeLayer(ROUTE_LAYER_ID)
            }

            if (style.getSource(ROUTE_SOURCE_ID) != null) {
                style.removeSource(ROUTE_SOURCE_ID)
            }
        }
    }

    fun orientarNorte() {
        val map = mapa ?: return
        map.animateCamera(CameraUpdateFactory.newCameraPosition(CameraPosition.Builder(map.cameraPosition).bearing(0.0).build()), 400)
    }

    // Actualiza únicamente la geometría: no recrea capas ni mueve la cámara.
    fun actualizarRutaRestante(puntos: List<LatLng>) {
        mapa?.getStyle { style ->
            val source = style.getSourceAs<GeoJsonSource>(ROUTE_SOURCE_ID) ?: return@getStyle
            if (puntos.size < 2) source.setGeoJson(org.maplibre.geojson.FeatureCollection.fromFeatures(emptyArray<Feature>()))
            else source.setGeoJson(Feature.fromGeometry(LineString.fromLngLats(puntos.map { Point.fromLngLat(it.longitude, it.latitude) })))
        }
    }

    fun dibujarRuta(puntos: List<LatLng>, encuadrar: Boolean = true,
                    tramos: List<com.example.vesmove.model.TrafficBand> = emptyList()) {
        val map = mapa ?: return

        if (puntos.size < 2) return

        val coordenadas = puntos.map {
            Point.fromLngLat(it.longitude, it.latitude)
        }

        val linea = Feature.fromGeometry(
            LineString.fromLngLats(coordenadas)
        )

        map.getStyle { style ->

            // Eliminar la ruta anterior
            routeTraffic.clear(style)
            if (style.getLayer(ROUTE_LAYER_ID) != null) {
                style.removeLayer(ROUTE_LAYER_ID)
            }

            if (style.getSource(ROUTE_SOURCE_ID) != null) {
                style.removeSource(ROUTE_SOURCE_ID)
            }

            // Crear la fuente GeoJSON
            val source = GeoJsonSource(
                ROUTE_SOURCE_ID,
                linea
            )

            style.addSource(source)

            // Línea base del navegador y del simulador
            val layer = LineLayer(
                ROUTE_LAYER_ID,
                ROUTE_SOURCE_ID
            ).withProperties(
                PropertyFactory.lineColor(
                    if (tramos.isNotEmpty()) Color.rgb(35,63,89) else if(ThemeMap.night(context)) Color.rgb(64,233,228) else Color.rgb(20,101,219)
                ),
                PropertyFactory.lineWidth(if (tramos.isEmpty()) 6f else 9f),
                PropertyFactory.lineCap(
                    Property.LINE_CAP_ROUND
                ),
                PropertyFactory.lineJoin(
                    Property.LINE_JOIN_ROUND
                )
            )

            if (style.getLayer(FLECHA_LAYER) != null) {
                style.addLayerBelow(layer, FLECHA_LAYER)
            } else {
                style.addLayer(layer)
            }
            routeTraffic.show(style, coordenadas, tramos, FLECHA_LAYER)
            if (!encuadrar) return@getStyle

            // Mostrar el recorrido completo
            val limites = LatLngBounds.Builder()

            puntos.forEach {
                limites.include(it)
            }

            map.animateCamera(
                CameraUpdateFactory.newLatLngBounds(
                    limites.build(),
                    100
                ),
                1200
            )
        }
    }

    // Cambiar el símbolo únicamente al iniciar o finalizar la navegación.
    fun cambiarModoNavegacion(activo: Boolean) {
        if (modoNavegacion == activo) return
        modoNavegacion = activo
        cancelarAnimacionGPS()
        mapa?.style?.showPoint("vm-gps", null, Color.BLUE)
        if (!activo) quitarFlecha()
        posicionVisual = null
        ultimaPosicionGPS?.let { actualizarMarcador(it) }
    }

    fun actualizarMarcador(posicion: LatLng) {
        if (!listo) return
        ultimaPosicionGPS = posicion
        if (posicionVisual == null) colocarGPS(posicion)
        else animarMarcadorGPS(posicion)
    }

    // Interpolación exclusivamente visual: no modifica la ubicación GPS real.
    private fun animarMarcadorGPS(destino: LatLng) {
        val origen = posicionVisual ?: return
        cancelarAnimacionGPS()

        if (pausado || origen == destino) {
            colocarGPS(destino)
            return
        }

        // Evitar recorrer todo el mapa al cruzar el meridiano de 180 grados.
        val deltaLongitud = ((destino.longitude - origen.longitude + 540.0) % 360.0) - 180.0
        animacionGPS = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = duracionAnimacionGPS
            interpolator = LinearInterpolator()
            addUpdateListener { animacion ->
                if (!destruido && !pausado) {
                    val fraccion = (animacion.animatedValue as Float).toDouble()
                    val latitud = origen.latitude + (destino.latitude - origen.latitude) * fraccion
                    val longitud = ((origen.longitude + deltaLongitud * fraccion + 540.0) % 360.0) - 180.0
                    colocarGPS(if (fraccion >= 1.0) destino else LatLng(latitud, longitud))
                }
            }
            start()
        }
    }

    private fun cancelarAnimacionGPS() {
        animacionGPS?.removeAllUpdateListeners()
        animacionGPS?.cancel()
        animacionGPS = null
    }

    // Controles manuales de zoom. No modifica las coordenadas GPS.
    fun cambiarZoom(delta: Double) {
        if (destruido) return
        val map = mapa ?: return
        map.animateCamera(CameraUpdateFactory.zoomBy(delta), 250)
    }

    fun centrarMapa(posicion: LatLng) {
        mapa?.animateCamera(
            CameraUpdateFactory.newLatLngZoom(
                posicion,
                16.0
            ),
            1000
        )
    }

    fun onStart() = mapView.onStart()
    private val refreshPalette=object:Runnable {
        override fun run(){
            if(destruido || pausado)return
            mapa?.style?.palette(ThemeMap.night(context))
            labels.invalidate()
            mapView.postDelayed(this,60000)
        }
    }
    fun onResume() {
        pausado = false
        mapView.onResume()
        refreshPalette.run()
    }
    fun onPause() {
        pausado = true
        mapView.removeCallbacks(refreshPalette)
        cancelarAnimacionGPS()
        ultimaPosicionGPS?.let { colocarGPS(it) }
        mapView.onPause()
    }
    fun onStop() = mapView.onStop()
    fun onSaveInstanceState(outState: Bundle) = mapView.onSaveInstanceState(outState)
    fun onLowMemory() = mapView.onLowMemory()
    fun onDestroy() {
        destruido = true
        cancelarAnimacionGPS()
        ultimaPosicionGPS = null
        labels.unbind()
        mapa = null
        mapView.onDestroy()
    }
}

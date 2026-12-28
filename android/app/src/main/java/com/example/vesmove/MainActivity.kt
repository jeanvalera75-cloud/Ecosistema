package com.example.vesmove

import com.google.android.material.dialog.MaterialAlertDialogBuilder
import android.Manifest
import androidx.activity.viewModels
import com.example.vesmove.simulation.Playback
import com.example.vesmove.simulation.chooseSchedule
import com.example.vesmove.simulation.chooseSpeed
import com.example.vesmove.simulation.chooseSignal
import android.location.Location
import com.example.vesmove.location.LocationManager
import com.example.vesmove.map.MapManager
import android.os.Bundle
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.ImageButton
import android.view.inputmethod.InputMethodManager
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.os.SystemClock
import com.example.vesmove.navigation.RouteTracker
import android.os.Handler
import android.os.Looper
import androidx.core.widget.doAfterTextChanged
import com.example.vesmove.model.SearchResult
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import com.example.vesmove.model.RouteData
import com.example.vesmove.navigation.NavigationManager
import com.example.vesmove.routing.RouteManager
import com.example.vesmove.search.SearchManager
import com.example.vesmove.search.District
import org.maplibre.android.MapLibre
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapView
import com.example.vesmove.account.*
import android.content.Intent
import androidx.lifecycle.lifecycleScope
import androidx.core.view.isVisible
import kotlinx.coroutines.launch

class MainActivity : MapActivity() {
    override val modoSimulador = false
}

abstract class MapActivity : AppCompatActivity() {
    protected abstract val modoSimulador: Boolean
    private val session by viewModels<TripSession>()
    private lateinit var explore: ExplorePanel
    private var district: District? = null

    private fun showDistrict(value: District?, fit: Boolean = true) {
        district = value
        mapManager.distrito(value,fit)
        findViewById<TextView>(R.id.districtLabel).text = value?.name ?: getString(R.string.district)
        findViewById<View>(R.id.districtRoute).isVisible = value != null
    }
    private val virtualTrip = com.example.vesmove.simulation.VirtualTrip()
    private var virtualSignals = org.json.JSONArray()
    private var seleccionarSemaforo: (() -> Unit)? = null
    private val store = AccountStore
    private var authorized = false
    private var reuse: ((Place, Place) -> Unit)? = null
    private fun notice(message: String) = Toast.makeText(applicationContext, message, Toast.LENGTH_LONG).show()

    private val accountResult = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode != RESULT_OK || store.user == null) return@registerForActivityResult
        val data = result.data ?: return@registerForActivityResult
        when (val goal = data.getStringExtra("goal")) {
            "simulator", "demo", "simulated" -> startActivity(Intent(this, SimulatorActivity::class.java)
                .putExtra("pastorDemo", goal=="demo").putExtra("owner",store.user?.id)
                .putExtra("from", data.getStringExtra("from")).putExtra("to",data.getStringExtra("to")))
            "gps" -> {
                session.pendingGPS = true
                if (locationManager.tieneUbicacionVigente()) iniciarNavegacion()
                else iniciarGPS()
            }
            "real" -> reuse?.invoke(
                Place.parse(org.json.JSONObject(data.getStringExtra("from")!!)),
                Place.parse(org.json.JSONObject(data.getStringExtra("to")!!))
            )
        }
    }

    private fun account(goal: String) {
        if (navigationManager.activa) { notice("Finaliza la navegación primero"); return }
        accountResult.launch(Intent(this, AccountActivity::class.java).putExtra("goal",goal))
    }

    private fun sessionValid() = store.user?.let { it.id == intent.getStringExtra("owner") } == true

    private fun expired(error: Throwable): Boolean {
        if (error !is ApiError || error.status != 401) return false
        if (!isFinishing) {
            authorized = false
            val account = store.user
            if (account != null && sessionValid()) lifecycleScope.launch { store.clear(applicationContext,account,false) }
            notice("Sesión caducada. Inicia sesión otra vez.")
            finish()
        }
        return true
    }

    private fun menuVirtual(demo: Boolean = false) = account(if (demo) "demo" else "simulator")

    private fun persist(seconds: Double) {
        val journey = session.journey ?: return
        session.journey = null
        if (journey.owner !== store.user) { notice("La sesión cambió. El recorrido no se guardó."); return }
        val app = applicationContext
        store.complete(app, journey, seconds) { Toast.makeText(app, it, Toast.LENGTH_LONG).show() }
    }

    private fun fleetLabel() {
        val n=session.vehicles
        findViewById<Button>(R.id.fleet).apply {
            text="Vehículos · "+n+(if(session.both)" por sentido" else "")+(session.kmh?.let{" · $it km/h"}?:"")
            isEnabled=session.playback==null && !virtualTrip.planning
        }
        findViewById<Button>(R.id.playSpeed).apply {
            isVisible=session.playback!=null
            text="Reproducir ×"+(session.playback?.factor?:10)
        }
    }

    private fun configureFleet() {
        val form=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;setPadding(44,16,44,8) }
        val count=TextView(this)
        val amount=android.widget.SeekBar(this).apply {
            max=9
            progress=session.vehicles-1
            count.text="Vehículos por sentido · ${progress+1}"
            setOnSeekBarChangeListener(object:android.widget.SeekBar.OnSeekBarChangeListener{
                override fun onStartTrackingTouch(v:android.widget.SeekBar?){}
                override fun onStopTrackingTouch(v:android.widget.SeekBar?){}
                override fun onProgressChanged(v:android.widget.SeekBar?,n:Int,u:Boolean){count.text="Vehículos por sentido · ${n+1}"}
            })
        }
        val dual=android.widget.CheckBox(this).apply {text="Simular ida y vuelta"; isChecked=session.both}
        val speed=EditText(this).apply {hint="Automática";inputType=2;setText(session.kmh?.toString()?:"")}
        form.addView(count);form.addView(amount);form.addView(dual)
        form.addView(TextView(this).apply{text="Velocidad simulada (1 a 150 km/h). Deja vacío para usar el tiempo de la ruta y los perfiles horarios donde estén disponibles."})
        form.addView(speed)
        MaterialAlertDialogBuilder(this).setTitle("Añadir vehículos").setView(form)
            .setNegativeButton("Cancelar",null).setPositiveButton("Aplicar"){_,_->
                val kmh=speed.text.toString().toIntOrNull()
                if(speed.text.isNotBlank()&&(kmh==null||kmh !in 1..150)) notice("Usa una velocidad de 1 a 150 km/h.")
                else {session.kmh=kmh; session.both=dual.isChecked; session.vehicles=amount.progress+1;fleetLabel()}
            }.show()
    }
    private fun pauseButton() {
        if(modoSimulador)fleetLabel()
        findViewById<Button>(R.id.simPause).apply {
            isVisible = session.playback != null
            setText(if (session.paused) R.string.resume else R.string.pause)
        }
    }

    private fun configurarPanelSimulador() {
        findViewById<View>(R.id.fleet).setOnClickListener { configureFleet() }
        findViewById<View>(R.id.playSpeed).setOnClickListener {
            val speeds=listOf(1,5,10,50,60,100)
            MaterialAlertDialogBuilder(this).setTitle("Velocidad de reproducción")
                .setItems(speeds.map{"×$it"}.toTypedArray()){_,i->
                    session.playback?.factor=speeds[i];session.reverse?.factor=speeds[i];fleetLabel()
                }.show()
        }
        val mapa = findViewById<View>(R.id.simPanelMapa)
        val rutas = findViewById<View>(R.id.simPanelRutas)
        val selector = findViewById<View>(R.id.simSelectorRutas)
        fun pestaña(esRuta: Boolean) {
            mapa.visibility = if (esRuta) View.GONE else View.VISIBLE
            rutas.visibility = if (esRuta) View.VISIBLE else View.GONE
            selector.visibility = if (esRuta) View.VISIBLE else View.GONE
            findViewById<View>(R.id.btnRuta).visibility = if (esRuta) View.VISIBLE else View.GONE
            findViewById<View>(R.id.filaBusqueda).visibility = if (esRuta) View.VISIBLE else View.GONE
            if (!esRuta) {
                cancelarBusqueda()
                findViewById<View>(R.id.scrollSugerencias).visibility = View.GONE
                WindowCompat.getInsetsController(window, rutas).hide(WindowInsetsCompat.Type.ime())
            }
            fun tab(id: Int, active: Boolean) {
                findViewById<Button>(id).apply {
                    isSelected = active
                    backgroundTintList = android.content.res.ColorStateList.valueOf(
                        getColor(if (active) R.color.vm_accent else R.color.vm_field))
                    setTextColor(getColor(if (active) R.color.vm_ink else R.color.vm_text))
                }
            }
            tab(R.id.simTabMapa, !esRuta)
            tab(R.id.simTabRutas, esRuta)
        }
        findViewById<Button>(R.id.simTabMapa).setOnClickListener { pestaña(false) }
        findViewById<Button>(R.id.simTabRutas).setOnClickListener { pestaña(true) }
        findViewById<Button>(R.id.simHorario).setOnClickListener { abrirSimulacion() }
        findViewById<Button>(R.id.simSemaforo).setOnClickListener { seleccionarSemaforo?.invoke() }
        findViewById<Button>(R.id.simLimpiar).setOnClickListener {
            invalidarPlan(); virtualSignals = org.json.JSONArray(); mapManager.limpiarSemaforosVirtuales()
        }
        pauseButton()
        findViewById<Button>(R.id.simPause).setOnClickListener {
            session.paused = !session.paused
            if (session.paused) virtualTrip.stop() else reanudarRecorrido()
            pauseButton()
        }
        findViewById<Button>(R.id.simDetener).setOnClickListener {
            invalidarPlan(); findViewById<TextView>(R.id.txtSimulacion).setText(R.string.trip_stopped)
        }
        findViewById<Button>(R.id.simVolver).setOnClickListener { finish() }
        pestaña(true)
    }
    private fun agregarVirtual(p: LatLng) {
        chooseSignal(virtualSignals.length()) { r, g, y ->
            invalidarPlan()
            virtualSignals.put(org.json.JSONObject().put("lat",p.latitude).put("lon",p.longitude).put("rojo",r).put("verde",g).put("amarillo",y))
            mapManager.agregarSemaforoVirtual(p)
        }
    }

    private fun iniciarVirtual() {
        if (!sessionValid() || !authorized) { finish(); return }
        val o=origenManual ?: ultimaUbicacion?.takeIf { locationManager.tieneUbicacionVigente() }
        val d=destinoSeleccionado
        if(o==null||d==null) { Toast.makeText(this,"Selecciona origen y destino",Toast.LENGTH_LONG).show(); return }
        if (o.distanceTo(d) < 10) { notice("Elige un origen y un destino distintos."); return }
        if (simulationState?.activo != true) { abrirSimulacion(); return }
        invalidarPlan()
        findViewById<TextView>(R.id.txtSimulacion).setText(R.string.planning_simulation)
        val schedule=simulationState ?: return
        fun failed(error:Throwable) {
            if(expired(error))return
            val msg=if(error is ApiError)error.message else "No se recibió una ruta válida. Prueba con otros puntos."
            findViewById<TextView>(R.id.txtSimulacion).text=msg
            fleetLabel()
        }
        fun preview(route:com.example.vesmove.simulation.TripPlan) {
            fun launchPreview(back:com.example.vesmove.simulation.TripPlan?) {
                mapManager.dibujarRuta(route.points)
                chooseSpeed(route, ::invalidarPlan) { factor ->
                    val account = store.user ?: return@chooseSpeed
                    if (!sessionValid() || !authorized) return@chooseSpeed
                    session.journey = Journey(account, Kind.SIMULATED, Place(nombreOrigen, o),
                        Place(nombreDestino, d), route.meters, SystemClock.elapsedRealtime())
                    session.playback=Playback(route,factor)
                    session.reverse=back?.let{Playback(it,factor)}
                    session.paused=false
                    pauseButton()
                    reanudarRecorrido()
                }
            }
            if(!session.both)launchPreview(null)
            else virtualTrip.plan(d,o,virtualSignals,session.kmh,schedule){result->
                result.fold({launchPreview(it.first())},::failed)
            }
        }
        virtualTrip.plan(o,d,virtualSignals,session.kmh,schedule){result->
            result.fold({routes->
                val options=routes.mapIndexed{i,r->"Ruta ${i+1} · %.2f km · %.1f min".format(r.meters/1000,r.total/60)}
                findViewById<TextView>(R.id.txtSimulacion).text=options.joinToString("\n")
                if(routes.size==1) preview(routes[0])
                else MaterialAlertDialogBuilder(this).setTitle("Comparar rutas")
                    .setItems(options.toTypedArray()){_,i->preview(routes[i])}
                    .setOnCancelListener{invalidarPlan()}.show()
            },::failed)
        }
        fleetLabel()
    }

    private fun reanudarRecorrido() {
        val state = session.playback ?: return
        if (!mapManager.listo || !screenActive || !authorized || session.paused || !sessionValid()) return
        val label = findViewById<TextView>(R.id.txtSimulacion)
        val reverse=session.reverse
        virtualTrip.play(state,reverse) { position, remaining ->
            val others=state.fleet(session.vehicles).toMutableList()
            if(reverse!=null && !reverse.done) {
                others.add(reverse.route.position(reverse.fraction).first)
                others.addAll(reverse.fleet(session.vehicles))
            }
            mapManager.fleet(others)
            if (remaining != null) {
                mapManager.actualizarRutaRestante(remaining)
                label.text = if(state.done && reverse?.done==false) "Vuelta · "+reverse.description() else state.description()
            }
            mapManager.actualizarSemaforosVirtuales(virtualSignals, maxOf(state.seconds,reverse?.seconds?:0.0))
            mapManager.mostrarVehiculoVirtual(position, state.stopped)
            if (state.done && reverse?.done!=false) {
                session.playback = null
                session.reverse=null
                mapManager.fleet(emptyList())
                pauseButton()
                persist(state.route.total)
                MaterialAlertDialogBuilder(this).setTitle("Recorrido finalizado")
                    .setMessage(label.text).setPositiveButton("Aceptar", null).show()
            }
        }
    }

    private val simulation = com.example.vesmove.simulation.SimulationManager()
    private var simulationBusy = false
    private var simulationState: com.example.vesmove.simulation.SimulationManager.State? = null

    private fun mostrarEstadoSimulacion(state: com.example.vesmove.simulation.SimulationManager.State) {
        simulationState = state
        findViewById<TextView>(R.id.txtSimulacion).text = if (state.activo)
            "Simulación · %02d:00 · %s".format(state.hora, state.dia) else "Simulación desactivada"
    }

    private fun abrirSimulacion() {
        if (!authorized || !sessionValid()) return
        if (simulationBusy || navigationManager.activa) {
            Toast.makeText(this, "Finaliza la navegación o espera la consulta", Toast.LENGTH_SHORT).show()
            return
        }
        simulationBusy = true
        simulation.status { result ->
            simulationBusy = false
            if (!lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return@status
            result.fold({ state ->
                mostrarEstadoSimulacion(state)
                chooseSchedule(state) { selection ->
                    simulationBusy = true
                    invalidarPlan()
                    simulationState = null
                    simulation.select(selection) { applied ->
                        simulationBusy = false
                        applied.fold({ nuevo ->
                            mostrarEstadoSimulacion(nuevo)
                            if (lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                                trafficManager.detener(); trafficManager.iniciar()
                                Toast.makeText(this, "Horario aplicado. Pulsa Simular navegación.", Toast.LENGTH_LONG).show()
                            }
                        }, { error ->
                            if (expired(error)) return@select
                            findViewById<TextView>(R.id.txtSimulacion).setText(R.string.schedule_unconfirmed)
                            Toast.makeText(this, "No se confirmó el horario: ${error.message}", Toast.LENGTH_LONG).show()
                        })
                    }
                }
            }, { error -> if (!expired(error)) notice("Servidor no disponible. Inténtalo de nuevo.") })
        }
    }


    private lateinit var trafficManager: com.example.vesmove.traffic.TrafficManager
    private var traficoConectado: Boolean? = null
    private lateinit var mapManager: MapManager
    private lateinit var locationManager: LocationManager

    private var ultimaUbicacion: LatLng? = null
    private var avisoPerdidaGPS = false

    private fun procesarEstadoGPS(estado: LocationManager.EstadoGPS) {
        when (estado) {
            LocationManager.EstadoGPS.SIN_SENAL -> {
                avisoPerdidaGPS = true
                cancelarRecalculo()
                navigationManager.invalidarMediciones()
                Toast.makeText(this, "Sin ubicación GPS válida. Esperando señal...", Toast.LENGTH_LONG).show()
            }
            LocationManager.EstadoGPS.DISPONIBLE -> {
                if (avisoPerdidaGPS) {
                    Toast.makeText(this, "Señal GPS recuperada", Toast.LENGTH_SHORT).show()
                }
                avisoPerdidaGPS = false
            }
            LocationManager.EstadoGPS.INACTIVO -> {
                cancelarRecalculo()
                avisoPerdidaGPS = false
                navigationManager.invalidarMediciones()
            }
            LocationManager.EstadoGPS.BUSCANDO -> Unit
        }
    }

    // ==========================================
    // GESTIÓN DE RUTAS
    // ==========================================

    private val routeManager by lazy { RouteManager() }

    private var rutaActual: RouteData?
        get() = session.route
        set(value) { session.route = value }
    private val routeTracker = RouteTracker()
    private var recalculando = false
    private var ultimoRecalculo: Long? = null

    private fun cancelarRecalculo() {
        if (recalculando) routeManager.invalidarSolicitud()
        recalculando = false
        routeTracker.reiniciar()
        ultimoRecalculo = null
    }

    private fun comprobarDesvio(location: Location, posicion: LatLng) {
        val ruta = rutaActual ?: return
        val destino = destinoSeleccionado ?: return
        if (!navigationManager.activa || recalculando ||
            !locationManager.tieneUbicacionVigente()) return
        if (!routeTracker.confirmarDesvio(location, ruta.puntos)) return
        val ahora = SystemClock.elapsedRealtime()
        if (ultimoRecalculo?.let { ahora - it < 15_000L } == true) return
        ultimoRecalculo = ahora
        recalculando = true
        routeTracker.reiniciar()
        Toast.makeText(this, "Recalculando ruta...", Toast.LENGTH_SHORT).show()
        routeManager.calcularRuta(posicion, destino,
            onSuccess = { nueva ->
                recalculando = false
                routeTracker.reiniciar()
                if (navigationManager.activa && destinoSeleccionado == destino &&
                    locationManager.tieneUbicacionVigente() && nueva.puntos.size >= 2) {
                    rutaActual = nueva
                    mapManager.dibujarRuta(nueva.puntos, false, nueva.traffic.bands)
                    Toast.makeText(this, "Ruta actualizada", Toast.LENGTH_SHORT).show()
                }
            },
            onError = {
                recalculando = false
                routeTracker.reiniciar()
                Toast.makeText(this, "No se pudo recalcular. Se conserva la ruta.", Toast.LENGTH_SHORT).show()
            }
        )
    }

    // ==========================================
    // VARIABLES DE NAVEGACIÓN GPS
    // ==========================================

    private val navigationManager = NavigationManager()

    private lateinit var btnIniciarNavegacion: Button
    private lateinit var btnFinalizarNavegacion: Button


    // ==========================================
    // INICIAR NAVEGACIÓN
    // ==========================================

    private fun iniciarNavegacion() {
        session.pendingGPS = false
        val owner = store.user ?: return notice("Inicia sesión para navegar y guardar tu ruta.")
        val posicion = ultimaUbicacion
        if (origenManual != null) {
            Toast.makeText(this, "Usa Mi ubicación para iniciar navegación GPS", Toast.LENGTH_LONG).show()
            return
        }

        if (!locationManager.tieneUbicacionVigente() || posicion == null ||
            !navigationManager.iniciar(posicion, destinoSeleccionado, rutaActual)) {

            Toast.makeText(
                this,
                "Ubicación, destino o ruta no disponible",
                Toast.LENGTH_SHORT
            ).show()

            return
        }

        if (session.journey == null) {
            session.journey = Journey(owner, Kind.REAL, Place(nombreOrigen,posicion),
                Place(nombreDestino,checkNotNull(destinoSeleccionado)), checkNotNull(rutaActual).distanciaMetros,
                SystemClock.elapsedRealtime())
        }
        session.resumeNavigation = false
        cancelarRecalculo()
        btnIniciarNavegacion.visibility = View.GONE
        findViewById<View>(R.id.btnRuta).visibility = View.GONE
        btnFinalizarNavegacion.visibility = View.VISIBLE

        mapManager.actualizarDireccion(navigationManager.direccionActual)
        mapManager.cambiarModoNavegacion(true)
        actualizarCamaraNavegacion(posicion)

        Toast.makeText(
            this,
            "Navegación iniciada",
            Toast.LENGTH_SHORT
        ).show()
    }

    // ==========================================
    // FINALIZAR NAVEGACIÓN
    // ==========================================

    private fun finalizarNavegacion(completed: Boolean = false) {
        if (!navigationManager.activa) return
        val journey = session.journey
        if (completed && journey != null) persist((SystemClock.elapsedRealtime() - journey.startMs) / 1000.0)
        session.journey = null
        cancelarRecalculo()
        session.resumeNavigation = false
        navigationManager.finalizar()
        mapManager.cambiarModoNavegacion(false)

        btnIniciarNavegacion.visibility = if (rutaActual != null) View.VISIBLE else View.GONE
        findViewById<View>(R.id.btnRuta).visibility =
            if (findViewById<View>(R.id.mapTab).isSelected) View.GONE else View.VISIBLE
        btnFinalizarNavegacion.visibility = View.GONE

        val posicion = ultimaUbicacion ?: return

        mapManager.restaurarCamara(posicion)

        Toast.makeText(
            this,
            "Navegación finalizada",
            Toast.LENGTH_SHORT
        ).show()
    }

    // ==========================================
    // CÁMARA DE NAVEGACIÓN
    // ==========================================

    private fun actualizarCamaraNavegacion(posicion: LatLng) {
        if (navigationManager.activa) {
            mapManager.camaraNavegacion(posicion, navigationManager.direccionActual)
        }
    }

    private var destinoSeleccionado: LatLng? = null
    private var origenManual: LatLng? = null
    private var nombreOrigen = "Mi ubicación"
    private var nombreDestino = ""
    private fun invalidarPlan() {
        session.playback = null
        session.reverse=null
        session.journey = null
        session.pendingGPS = false
        session.paused = false
        pauseButton()
        session.resumeNavigation = false
        virtualTrip.stop()
        if(modoSimulador) fleetLabel()
        mapManager.quitarVehiculoVirtual()
        if (modoSimulador) {
            mapManager.actualizarSemaforosVirtuales(virtualSignals, 0.0)
            findViewById<TextView>(R.id.txtSimulacion).setText(R.string.choose_route)
        }
        if (navigationManager.activa) finalizarNavegacion()
        cancelarRecalculo()
        routeManager.invalidarSolicitud()
        rutaActual = null
        mapManager.limpiarRuta()
        btnIniciarNavegacion.visibility = View.GONE
    }

    private lateinit var searchManager: SearchManager

    // ==========================================
    // CALCULAR RUTA
    // ==========================================

    private fun calcularRuta(
        origen: LatLng,
        destino: LatLng
    ) {

        if (navigationManager.activa) finalizarNavegacion()
        btnIniciarNavegacion.visibility = View.GONE

        rutaActual = null
        mapManager.limpiarRuta()

        Toast.makeText(
            this,
            "Calculando ruta...",
            Toast.LENGTH_SHORT
        ).show()

        routeManager.calcularRuta(
            origen = origen,
            destino = destino,

            onSuccess = { ruta ->

                rutaActual = ruta

                mapManager.dibujarRuta(ruta.puntos, tramos = ruta.traffic.bands)
                if (screenActive) mostrarInformacionRuta()

                if (ruta.puntos.size >= 2 &&
                    !navigationManager.activa && origenManual == null) {

                    btnIniciarNavegacion.visibility =
                        View.VISIBLE
                }
            },

            onError = { mensaje ->

                Toast.makeText(
                    this,
                    "Error al calcular ruta: $mensaje",
                    Toast.LENGTH_LONG
                ).show()
            }
        )
    }

    // ==========================================
    // MOSTRAR INFORMACIÓN DE LA RUTA
    // ==========================================

    private fun mostrarInformacionRuta() {

        val ruta = rutaActual ?: return

        val seconds = kotlin.math.round(ruta.duracionSegundos).toLong()
        val mensaje = String.format(
            java.util.Locale.getDefault(),
            "%.2f km · %d min %02d s estimados",
            ruta.distanciaKilometros, seconds / 60, seconds % 60
        )

        MaterialAlertDialogBuilder(this)
            .setTitle("Ruta encontrada")
            .setMessage(listOf(mensaje, ruta.fuente, ruta.traffic.legend).filter { it.isNotEmpty() }.joinToString("\n\n"))
            .setPositiveButton("Aceptar", null)
            .show()
    }

    // ==========================================
    // BÚSQUEDA DE DESTINOS
    // ==========================================

    private val esperaBusqueda = Handler(Looper.getMainLooper())
    private var consultaPendiente: Runnable? = null

    private fun cancelarBusqueda() {
        consultaPendiente?.let { esperaBusqueda.removeCallbacks(it) }
        consultaPendiente = null
        searchManager.invalidar()
    }

    private fun mostrarDestino(

        posicion: LatLng,
        nombre: String
    ) {

        if (!mapManager.listo) return
        invalidarPlan()
        mapManager.mostrarDestino(posicion, nombre)
        destinoSeleccionado = posicion
        nombreDestino = nombre
    }

    private val permisoUbicacion =
        registerForActivityResult(
            ActivityResultContracts.RequestMultiplePermissions()
        ) { permisos ->

            val autorizado =
                permisos[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
                        permisos[Manifest.permission.ACCESS_COARSE_LOCATION] == true

            if (autorizado) {
                iniciarGPS()
            } else {
                Toast.makeText(
                    this,
                    "Se necesita permiso para mostrar tu ubicación",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

    // ==========================================
    // SEGUIMIENTO GPS EN TIEMPO REAL
    // ==========================================

    private fun procesarUbicacion(location: Location) {
        val posicion = LatLng(location.latitude, location.longitude)
        ultimaUbicacion = posicion
        mapManager.actualizarMarcador(posicion)

        if ((session.resumeNavigation || session.pendingGPS) && !navigationManager.activa && mapManager.listo) {
            session.resumeNavigation = false
            iniciarNavegacion()
        }
        navigationManager.actualizarUbicacion(location)
        mapManager.actualizarDireccion(navigationManager.direccionActual)

        if (navigationManager.activa) {
            val destination = destinoSeleccionado
            if (destination != null && posicion.distanceTo(destination) <= 30.0) {
                finalizarNavegacion(completed = true)
                return
            }
            actualizarCamaraNavegacion(posicion)
            comprobarDesvio(location, posicion)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        MapLibre.getInstance(this)
        setContentView(R.layout.activity_main)
        val history = findViewById<View>(R.id.historyTab)
        history.setOnClickListener { account("history") }
        findViewById<View>(R.id.openAccount).setOnClickListener {
            account(if (modoSimulador) "simHistory" else "profile")
        }
        findViewById<View>(R.id.profileTab).setOnClickListener { account("profile") }
        if (!modoSimulador) findViewById<View>(R.id.openAccount).isVisible=false
        if (modoSimulador) {
            findViewById<View>(R.id.controlesMapa).isVisible = false
            findViewById<View>(R.id.simOpen).visibility = View.GONE
            findViewById<View>(R.id.btnUbicacion).visibility = View.GONE
            findViewById<View>(R.id.simVolver).visibility = View.VISIBLE
            findViewById<View>(R.id.simulatorControls).visibility = View.VISIBLE
            findViewById<TextView>(R.id.brand).setText(R.string.simulator)
            findViewById<Button>(R.id.btnRuta).setText(R.string.simulate)
        }

        // Mantener los controles fuera de las barras del sistema y del teclado.
        val controles = findViewById<View>(R.id.controlesMapa)
        val margen = (12 * resources.displayMetrics.density).toInt()
        ViewCompat.setOnApplyWindowInsetsListener(controles) { vista, insets ->
            val seguro = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            val editing = insets.isVisible(WindowInsetsCompat.Type.ime())
            val visibility = if (editing) View.GONE else View.VISIBLE
            findViewById<View>(R.id.actions).visibility = visibility
            findViewById<View>(R.id.mapTools).visibility = visibility
            vista.setPadding(margen + seguro.left, margen + seguro.top,
                margen + seguro.right, margen + seguro.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(controles)

        if (modoSimulador) nombreOrigen = "Sin seleccionar"
        savedInstanceState?.let { state ->
            fun point(key: String) = state.getDoubleArray(key)?.let { LatLng(it[0], it[1]) }
            origenManual = point("origen")
            destinoSeleccionado = point("destino")
            nombreOrigen = state.getString("nombreOrigen", nombreOrigen)
            nombreDestino = state.getString("nombreDestino", "")
            virtualSignals = org.json.JSONArray(state.getString("signals", "[]"))
        }
        val demo = modoSimulador && savedInstanceState == null && intent.getBooleanExtra("pastorDemo", false)
        if (demo) {
            origenManual = pastorStart
            nombreOrigen = "Pastor Sevilla · norte"
            destinoSeleccionado = pastorEnd
            nombreDestino = "Pastor Sevilla · sur"
        }
        if (demo){session.vehicles=3;session.both=true}
        if (modoSimulador && savedInstanceState == null) {
            intent.getStringExtra("from")?.let {
                val place = Place.parse(org.json.JSONObject(it))
                origenManual = place.point
                nombreOrigen = place.name
            }
            intent.getStringExtra("to")?.let {
                val place = Place.parse(org.json.JSONObject(it))
                destinoSeleccionado = place.point
                nombreDestino = place.name
            }
        }
        searchManager = SearchManager(this)

        locationManager = LocationManager(
            context = this,
            onLocation = ::procesarUbicacion,
            onEstado = ::procesarEstadoGPS,
            onError = { mensaje ->
                Toast.makeText(this, mensaje, Toast.LENGTH_LONG).show()
            }
        )

        mapManager = MapManager(this, findViewById<MapView>(R.id.mapView), findViewById(R.id.mapLabels), lifecycleScope)
        trafficManager = com.example.vesmove.traffic.TrafficManager(
            mostrar = { datos ->
                mapManager.mostrarTrafico(datos)
                if (traficoConectado != true) Toast.makeText(this, "Tráfico experimental conectado", Toast.LENGTH_SHORT).show()
                traficoConectado = true
            },
            error = { error ->
                if (expired(error)) return@TrafficManager
                mapManager.mostrarTrafico(org.maplibre.geojson.FeatureCollection.fromFeatures(emptyList<org.maplibre.geojson.Feature>()))
                if (traficoConectado != false) Toast.makeText(this, "Servidor de tráfico no disponible", Toast.LENGTH_SHORT).show()
                traficoConectado = false
            }
        )
        mapManager.iniciar(savedInstanceState) {
            mapManager.destacarCorredor(!modoSimulador && explore.exploring)
            savedInstanceState?.getString("districtId")?.let { code ->
                searchManager.listDistricts { entries ->
                    if (explore.exploring && district == null) showDistrict(entries.find { it.code == code }, false)
                }
            }
            mapManager.marcarOrigen(origenManual)
            destinoSeleccionado?.let { mapManager.mostrarDestino(it, nombreDestino, false) }
            for (i in 0 until virtualSignals.length()) {
                val signal = virtualSignals.getJSONObject(i)
                mapManager.agregarSemaforoVirtual(LatLng(signal.getDouble("lat"), signal.getDouble("lon")))
            }
            rutaActual?.let { mapManager.dibujarRuta(it.puntos, false, it.traffic.bands) }
                ?: session.playback?.route?.points?.let { mapManager.dibujarRuta(it, false) }
            if (demo) {
                mapManager.centrarMapa(pastorStart)
                Toast.makeText(this, R.string.demo_hint, Toast.LENGTH_LONG).show()
            }
            reanudarRecorrido()
            ultimaUbicacion?.let { mapManager.actualizarMarcador(it) }
            if (!modoSimulador && locationManager.tienePermisoPreciso()) iniciarGPS()
        }

        findViewById<ImageButton>(R.id.btnUbicacion)
            .setOnClickListener {

                if (!locationManager.tienePermisoPreciso()) {
                    pedirPermisos()
                } else {
                    ultimaUbicacion?.let { posicion ->
                        mapManager.centrarMapa(posicion)
                    } ?: run {
                        Toast.makeText(
                            this,
                            "Esperando señal GPS...",
                            Toast.LENGTH_SHORT
                        ).show()
                        iniciarGPS()
                    }

                }

            }

        findViewById<View>(R.id.btnNorte).setOnClickListener { mapManager.orientarNorte() }
        val etBuscar = findViewById<EditText>(R.id.etBuscar)
        val btnBuscar = findViewById<ImageButton>(R.id.btnBuscar)
        val btnRuta = findViewById<Button>(R.id.btnRuta)
        findViewById<View>(R.id.simOpen).setOnClickListener { menuVirtual() }

        findViewById<ImageButton>(R.id.btnZoomMas).setOnClickListener {
            mapManager.cambiarZoom(1.0)
        }
        findViewById<ImageButton>(R.id.btnZoomMenos).setOnClickListener {
            mapManager.cambiarZoom(-1.0)
        }
        val panel = findViewById<LinearLayout>(R.id.panelSugerencias)
        val scroll = findViewById<View>(R.id.scrollSugerencias)
        val limpiar = findViewById<ImageButton>(R.id.btnLimpiarBusqueda)
        var seleccionando = false
        var buscandoOrigen = false
        var cursorOrigen: Boolean? = null
        var cursorSemaforo = false
        val origenBoton = findViewById<Button>(R.id.btnOrigen)
        val cursor = findViewById<View>(R.id.cursorMapa)
        val confirmar = findViewById<Button>(R.id.btnConfirmarPunto)
        val cancelar = findViewById<Button>(R.id.btnCancelarPunto)
        val barra = findViewById<View>(R.id.barraSelector)
        fun textoBusqueda(texto: String) {
            seleccionando = true
            etBuscar.setText(texto)
            seleccionando = false
        }
        fun refrescarOrigen() { origenBoton.text = getString(R.string.from_place,nombreOrigen) }
        fun asignarOrigen(p: LatLng?, nombre: String) {
            invalidarPlan()
            origenManual = p
            nombreOrigen = nombre
            mapManager.marcarOrigen(p)
            refrescarOrigen()
        }
        fun cerrarCursor() {
            cursorOrigen = null
            cursorSemaforo = false
            cursor.visibility = View.GONE
            confirmar.visibility = View.GONE
            cancelar.visibility = View.GONE
            barra.visibility = View.VISIBLE
            findViewById<View>(R.id.filaBusqueda).visibility = if (!modoSimulador || findViewById<View>(R.id.simSelectorRutas).visibility == View.VISIBLE) View.VISIBLE else View.GONE
            btnIniciarNavegacion.visibility = if (!modoSimulador && rutaActual != null && origenManual == null) View.VISIBLE else View.GONE
            btnRuta.visibility = if (!modoSimulador || findViewById<View>(R.id.simPanelRutas).visibility == View.VISIBLE) View.VISIBLE else View.GONE
        }
        fun ocultarPanel() {
            panel.removeAllViews()
            panel.visibility = View.GONE
            scroll.visibility = View.GONE
        }
        explore = ExplorePanel(this, modoSimulador)
        fun switchTab(map: Boolean) {
            cancelarBusqueda()
            ocultarPanel()
            buscandoOrigen = false
            etBuscar.clearFocus()
            WindowCompat.getInsetsController(window, etBuscar).hide(WindowInsetsCompat.Type.ime())
            textoBusqueda(if (map) "" else nombreDestino)
            explore.selectMap(map)
            if (district != null) showDistrict(null)
            mapManager.destacarCorredor(map)
            if (navigationManager.activa) btnRuta.visibility = View.GONE
        }
        explore.setup({ name, point ->
            if (mapManager.listo) {
                mostrarDestino(point, name)
                switchTab(false)
            } else Toast.makeText(this, "Esperando mapa…", Toast.LENGTH_SHORT).show()
        }, { menuVirtual(true) })
        findViewById<View>(R.id.chooseDistrict).setOnClickListener {
            if (!mapManager.listo) { notice("Esperando mapa…"); return@setOnClickListener }
            cancelarBusqueda()
            ocultarPanel()
            etBuscar.clearFocus()
            WindowCompat.getInsetsController(window, etBuscar).hide(WindowInsetsCompat.Type.ime())
            searchManager.listDistricts { districts ->
                if (!screenActive || isFinishing || !explore.exploring) return@listDistricts
                MaterialAlertDialogBuilder(this).setTitle("Distritos de Lima")
                    .setItems(districts.map { it.name }.toTypedArray()) { _, index ->
                        val d=districts[index]
                        textoBusqueda(d.name)
                        showDistrict(d)
                    }.setNegativeButton("Cancelar",null).show()
            }
        }
        findViewById<View>(R.id.districtRoute).setOnClickListener {
            val d = district ?: return@setOnClickListener
            mostrarDestino(d.center, d.name + " · punto de referencia")
            switchTab(false)
        }
        reuse = { from, to ->
            if (mapManager.listo) {
                asignarOrigen(from.point,from.name)
                mostrarDestino(to.point,to.name)
                switchTab(false)
            } else notice("El mapa se está preparando. Vuelve a abrir el recorrido.")
        }
        findViewById<View>(R.id.mapTab).setOnClickListener { if(!findViewById<View>(R.id.filaBusqueda).isVisible)findViewById<View>(R.id.collapse).performClick(); switchTab(true) }
        findViewById<View>(R.id.routeTab).setOnClickListener { if(!findViewById<View>(R.id.filaBusqueda).isVisible)findViewById<View>(R.id.collapse).performClick(); switchTab(false) }
        val collapse = findViewById<ImageButton>(R.id.collapse)
        var folded = false
        collapse.setOnClickListener {
            folded = !folded
            cancelarBusqueda()
            ocultarPanel()
            etBuscar.clearFocus()
            WindowCompat.getInsetsController(window, etBuscar).hide(WindowInsetsCompat.Type.ime())
            val showRoute = !folded && (!modoSimulador ||
                findViewById<View>(R.id.simPanelMapa).visibility != View.VISIBLE)
            findViewById<View>(R.id.simulatorControls).visibility =
                if (modoSimulador && !folded) View.VISIBLE else View.GONE
            if (!modoSimulador) {

                findViewById<View>(R.id.explore).visibility = if (!folded && explore.exploring) View.VISIBLE else View.GONE
            }
            findViewById<View>(R.id.simPanelRutas).visibility = if (showRoute && !explore.exploring) View.VISIBLE else View.GONE
            findViewById<View>(R.id.filaBusqueda).visibility = if (showRoute) View.VISIBLE else View.GONE
            collapse.animate().rotation(if (folded) 180f else 0f).setDuration(150).start()
            collapse.contentDescription = getString(if (folded) R.string.expand else R.string.collapse)
        }
        fun abrirCursor(esOrigen: Boolean, esSemaforo: Boolean = false) {
            if (!mapManager.listo) return
            if (navigationManager.activa) finalizarNavegacion()
            routeManager.invalidarSolicitud()
            cancelarBusqueda(); ocultarPanel()
            buscandoOrigen = false
            etBuscar.hint = "Elegir destino"
            textoBusqueda(nombreDestino)
            etBuscar.clearFocus()
            (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(etBuscar.windowToken, 0)
            cursorOrigen = esOrigen
            cursorSemaforo = esSemaforo
            cursor.visibility = View.VISIBLE
            confirmar.text = if (esSemaforo) "Confirmar semáforo" else if (esOrigen) "Confirmar origen" else "Confirmar destino"
            confirmar.visibility = View.VISIBLE
            cancelar.visibility = View.VISIBLE
            barra.visibility = View.GONE
            findViewById<View>(R.id.filaBusqueda).visibility = View.GONE
            btnIniciarNavegacion.visibility = View.GONE
            btnRuta.visibility = View.GONE
        }
        seleccionarSemaforo = { abrirCursor(false, true) }
        fun buscarOrigen() {
            cancelarBusqueda()
            ocultarPanel()
            buscandoOrigen = true
            textoBusqueda("")
            etBuscar.hint = "Buscar origen"
            etBuscar.requestFocus()
            WindowCompat.getInsetsController(window, etBuscar).show(WindowInsetsCompat.Type.ime())
        }
        origenBoton.setOnClickListener {
            if (modoSimulador) {
                MaterialAlertDialogBuilder(this).setTitle("Origen simulado")
                    .setItems(arrayOf("Buscar dirección", "Seleccionar en mapa")) { _, i ->
                        if (i == 0) { buscarOrigen() } else abrirCursor(true)
                    }.show()
                return@setOnClickListener
            }
            MaterialAlertDialogBuilder(this).setTitle("Punto de partida")
                .setItems(arrayOf("Mi ubicación", "Buscar dirección", "Seleccionar en mapa")) { _, i ->
                    when(i) {
                        0 -> {
                            cancelarBusqueda()
                            ocultarPanel()
                            buscandoOrigen = false
                            asignarOrigen(null, "Mi ubicación")
                            textoBusqueda(nombreDestino)
                            etBuscar.hint = "Elegir destino"
                            solicitarPermisos()
                        }
                        1 -> { buscarOrigen() }
                        2 -> abrirCursor(true)
                    }
                }.show()
        }
        findViewById<View>(R.id.btnDestinoMapa).setOnClickListener { abrirCursor(false) }
        confirmar.setOnClickListener {
            val p = mapManager.puntoCentral() ?: return@setOnClickListener
            if (cursorSemaforo) {
                cerrarCursor()
                agregarVirtual(p)
                return@setOnClickListener
            }
            val nombre = String.format(java.util.Locale.US, "%.5f, %.5f", p.latitude, p.longitude)
            if (cursorOrigen == true) asignarOrigen(p, nombre) else { mostrarDestino(p, nombre); textoBusqueda(nombre) }
            cerrarCursor()
        }
        cancelar.setOnClickListener { cerrarCursor() }
        findViewById<View>(R.id.btnIntercambiar).setOnClickListener {
            val o = origenManual ?: ultimaUbicacion?.takeIf { locationManager.tieneUbicacionVigente() }
            val d = destinoSeleccionado
            if (o == null || d == null) { Toast.makeText(this, "Selecciona ambos puntos", Toast.LENGTH_SHORT).show(); return@setOnClickListener }
            val anterior = nombreOrigen
            asignarOrigen(d, nombreDestino)
            mostrarDestino(o, anterior)
            buscandoOrigen = false; cancelarBusqueda(); ocultarPanel(); textoBusqueda(nombreDestino); etBuscar.hint = "Elegir destino"
        }
        findViewById<View>(R.id.btnLimpiarPlan).setOnClickListener {
            cancelarBusqueda(); ocultarPanel(); asignarOrigen(null, if (modoSimulador) "Sin seleccionar" else "Mi ubicación")
            destinoSeleccionado = null; nombreDestino = ""; mapManager.quitarDestino()
            buscandoOrigen = false; textoBusqueda(""); etBuscar.hint = "Elegir destino"
        }
        fun showSuggestions() {
            panel.visibility = View.VISIBLE
            scroll.visibility = View.VISIBLE
            scroll.post {
                if (scroll.isShown) {
                    val planner = findViewById<android.widget.ScrollView>(R.id.planner)
                    planner.scrollTo(0, (scroll.top - etBuscar.height - margen).coerceAtLeast(0))
                }
            }
        }
        fun mensaje(texto: String) {
            panel.removeAllViews()
            panel.addView(TextView(this).apply {
                text = texto
                setTextColor(getColor(R.color.vm_label))
                setPadding(margen, margen, margen, margen)
            })
            showSuggestions()
        }
        fun mostrarResultados(resultados: List<SearchResult>) {
            if (resultados.isEmpty()) { mensaje("No se encontraron resultados"); return }
            panel.removeAllViews()
            resultados.forEach { resultado ->
                val fila = layoutInflater.inflate(R.layout.item_search_result, panel, false)
                fila.findViewById<TextView>(R.id.nombreResultado).text = resultado.nombre
                fila.findViewById<TextView>(R.id.direccionResultado).text = resultado.direccion
                fila.setOnClickListener {
                    if (!mapManager.listo) {
                        Toast.makeText(this, "Esperando mapa...", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    cancelarBusqueda()
                    seleccionando = true
                    etBuscar.setText(resultado.nombre)
                    etBuscar.setSelection(etBuscar.text.length)
                    seleccionando = false
                    ocultarPanel()
                    (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager)
                        .hideSoftInputFromWindow(etBuscar.windowToken, 0)
                    etBuscar.clearFocus()
                    if (explore.exploring && !buscandoOrigen && resultado.distrito != null) {
                        showDistrict(resultado.distrito)
                    } else if (buscandoOrigen) {
                        asignarOrigen(resultado.posicion, resultado.nombre)
                        mapManager.centrarMapa(resultado.posicion)
                        buscandoOrigen = false
                        etBuscar.hint = "Elegir destino"
                        textoBusqueda(nombreDestino)
                    } else {
                        mostrarDestino(resultado.posicion, resultado.nombre)
                        if (explore.exploring) switchTab(false)
                    }
                }
                panel.addView(fila)
            }
            showSuggestions()
        }
        fun ejecutarBusqueda(confirmar:Boolean = false) {
            cancelarBusqueda()
            val texto = etBuscar.text.toString().trim()
            if (texto.length < 3) { ocultarPanel(); return }
            mensaje("Buscando...")
            searchManager.buscar(texto, confirmar, ::mostrarResultados, ::mensaje)
        }
        etBuscar.doAfterTextChanged {
            limpiar.visibility = if (it.isNullOrEmpty()) View.GONE else View.VISIBLE
            if (!seleccionando) {
                if (district != null) showDistrict(null)
                if (!explore.exploring && !buscandoOrigen && destinoSeleccionado != null) {
                    invalidarPlan()
                    destinoSeleccionado = null
                    nombreDestino = ""
                    mapManager.quitarDestino()
                }
                cancelarBusqueda()
                ocultarPanel()
                if ((it?.toString()?.trim()?.length ?: 0) >= 3) {
                    val tarea = Runnable { ejecutarBusqueda() }
                    consultaPendiente = tarea
                    esperaBusqueda.postDelayed(tarea, 500L)
                }
            }
        }
        limpiar.setOnClickListener { etBuscar.text.clear(); cancelarBusqueda(); ocultarPanel() }
        btnBuscar.setOnClickListener { ejecutarBusqueda(true) }
        etBuscar.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH) { ejecutarBusqueda(true); true } else false
        }

        btnRuta.setOnClickListener {
            if (simulationBusy || !mapManager.listo) return@setOnClickListener
            if (buscandoOrigen) {
                Toast.makeText(this, "Selecciona el origen primero", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            if (modoSimulador) { iniciarVirtual(); return@setOnClickListener }

            val origen = origenManual ?: ultimaUbicacion
            val destino = destinoSeleccionado

            if (destino == null) {
                Toast.makeText(
                    this,
                    "Primero selecciona un destino",
                    Toast.LENGTH_SHORT
                ).show()

            } else if (origenManual == null && !tienePermiso()) {
                pedirPermisos()
            } else if (origen == null || (origenManual == null && !locationManager.tieneUbicacionVigente())) {
                Toast.makeText(
                    this,
                    if (locationManager.tienePermisoPreciso()) "Esperando ubicación GPS..." else avisoPrecision,
                    Toast.LENGTH_SHORT
                ).show()

            } else {
                if (origen.distanceTo(destino) < 10) notice("Elige un origen y un destino distintos.")
                else calcularRuta(origen, destino)
            }
        }

        // ==========================================
        // BOTONES DE NAVEGACIÓN
        // ==========================================

        btnIniciarNavegacion =
            findViewById(R.id.btnIniciarNavegacion)

        btnFinalizarNavegacion =
            findViewById(R.id.btnFinalizarNavegacion)

        btnIniciarNavegacion.setOnClickListener { account("gps") }
        btnFinalizarNavegacion.setOnClickListener {
            MaterialAlertDialogBuilder(this)
                .setTitle("Finalizar navegación")
                .setMessage("Confirma que completaste la ruta para guardarla en Realizadas.")
                .setPositiveButton("Guardar") { _,_ -> finalizarNavegacion(true) }
                .setNegativeButton("Descartar") { _,_ -> finalizarNavegacion() }
                .setNeutralButton(R.string.cancel,null).show()
        }
        etBuscar.isSaveEnabled = false
        textoBusqueda(nombreDestino)
        refrescarOrigen()
        if (rutaActual != null && origenManual == null) btnIniciarNavegacion.visibility = View.VISIBLE
        if (modoSimulador) configurarPanelSimulador() else {
            explore.selectMap(savedInstanceState?.getBoolean("exploring") ?: (destinoSeleccionado == null && origenManual == null))
            if (explore.exploring) textoBusqueda("")
        }

    }

    private fun tienePermiso(): Boolean = locationManager.tienePermiso()

    private fun solicitarPermisos() {
        if (tienePermiso()) iniciarGPS() else pedirPermisos()
    }

    private fun pedirPermisos() {
        permisoUbicacion.launch(arrayOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ))
    }

    private fun iniciarGPS() {
        if (!screenActive) return
        if (locationManager.tienePermisoPreciso()) locationManager.iniciar()
        else Toast.makeText(this, avisoPrecision, Toast.LENGTH_LONG).show()
    }

    private val avisoPrecision = "Activa la ubicación precisa en Permisos o elige un origen manual"

    override fun onStart() {
        super.onStart()
        mapManager.onStart()
    }

    private var screenActive = false

    override fun onResume() {
        super.onResume()
        screenActive = true
        mapManager.onResume()
        if (modoSimulador) {
            if (!sessionValid()) { finish(); return }
            simulationBusy = true
            simulation.status { result ->
                simulationBusy = false
                if (!screenActive || !sessionValid()) return@status
                result.onSuccess { state ->
                    authorized = true
                    findViewById<View>(R.id.controlesMapa).isVisible = true
                    simulationState = state
                    trafficManager.iniciar()
                    if (session.playback != null) reanudarRecorrido() else {
                        mostrarEstadoSimulacion(state)
                        if (intent.getBooleanExtra("pastorDemo",false)) {
                            intent.removeExtra("pastorDemo")
                            abrirSimulacion()
                        }
                    }
                }.onFailure { error ->
                    if (!expired(error)) {
                        notice("No se pudo verificar la sesión del simulador. Vuelve a intentarlo.")
                        finish()
                    }
                }
            }
        }

        if (!modoSimulador && mapManager.listo && locationManager.tienePermisoPreciso()) {
            iniciarGPS()
        }
    }

    override fun onPause() {
        screenActive = false
        if (modoSimulador) {
            simulation.cancel()
            simulationBusy = false
            authorized = false
            findViewById<View>(R.id.controlesMapa).isVisible = false
        }
        virtualTrip.stop()
        trafficManager.detener()
        cancelarBusqueda()
        findViewById<View>(R.id.scrollSugerencias).visibility = View.GONE
        detenerGPS()
        mapManager.onPause()
        super.onPause()
    }

    override fun onStop() {
        detenerGPS()
        mapManager.onStop()
        super.onStop()
    }

    private fun detenerGPS() = locationManager.detener()

    override fun onSaveInstanceState(outState: Bundle) {
        origenManual?.let { outState.putDoubleArray("origen", doubleArrayOf(it.latitude, it.longitude)) }
        destinoSeleccionado?.let { outState.putDoubleArray("destino", doubleArrayOf(it.latitude, it.longitude)) }
        outState.putBoolean("exploring", explore.exploring)
        district?.let { outState.putString("districtId",it.code) }
        outState.putString("nombreOrigen", nombreOrigen)
        outState.putString("nombreDestino", nombreDestino)
        outState.putString("signals", virtualSignals.toString())
        if (navigationManager.activa) session.resumeNavigation = true
        mapManager.onSaveInstanceState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onLowMemory() {
        super.onLowMemory()
        mapManager.onLowMemory()
    }

    override fun onDestroy() {
        virtualTrip.stop()
        simulation.close()
        trafficManager.cerrar()
        navigationManager.finalizar()
        detenerGPS()
        mapManager.onDestroy()
        super.onDestroy()
        routeManager.cerrar()

        esperaBusqueda.removeCallbacksAndMessages(null)
        searchManager.cerrar()
    }
}

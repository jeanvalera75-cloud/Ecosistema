package com.example.vesmove.account

import com.google.android.material.dialog.MaterialAlertDialogBuilder
import android.content.Intent
import android.content.res.ColorStateList
import android.os.Bundle
import android.text.format.DateUtils
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.*
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.view.isEmpty
import androidx.lifecycle.lifecycleScope
import com.example.vesmove.R
import com.example.vesmove.MainActivity
import kotlinx.coroutines.*
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

class AccountActivity : AppCompatActivity() {
    private val goal get() = intent.getStringExtra("goal") ?: "history"
    private val entries get() = findViewById<LinearLayout>(R.id.entries)
    private val store = AccountStore
    private val email get() = findViewById<EditText>(R.id.accountEmail)
    private val password get() = findViewById<EditText>(R.id.accountPassword)
    private val status get() = findViewById<TextView>(R.id.accountStatus)
    private var kind = Kind.REAL
    private var registering = false
    private var request: Job? = null
    private fun view(id: Int) = findViewById<View>(id)

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_account)
        ViewCompat.setOnApplyWindowInsetsListener(view(R.id.accountScroll)) { v, insets ->
            val pad = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(pad.left, pad.top, pad.right, pad.bottom)
            insets
        }
        kind = if (state?.getBoolean("simulated") == true || (state == null && goal=="simHistory"))
            Kind.SIMULATED else Kind.REAL
        registering = state?.getBoolean("register") == true
        view(R.id.closeAccount).setOnClickListener { finish() }
        view(R.id.toggleLamp).setOnClickListener { findViewById<LampCard>(R.id.lampCard).change() }
        view(R.id.authChange).setOnClickListener { registering = true; showLogin() }
        view(R.id.authLogin).setOnClickListener { registering = false; showLogin() }
        view(R.id.showPass).setOnClickListener {
            val mask=password.transformationMethod==null
            password.transformationMethod=if(mask) android.text.method.PasswordTransformationMethod.getInstance() else null
            password.setSelection(password.length())
            it.contentDescription=if(mask) "Mostrar contraseña" else "Ocultar contraseña"
        }
        view(R.id.resend).setOnClickListener {
            val address=email.text.toString().trim()
            if(!android.util.Patterns.EMAIL_ADDRESS.matcher(address).matches()) message("Escribe tu correo electrónico.")
            else action {
                val data=withContext(Dispatchers.IO) { store.api.fetch("/auth/resend",null,JSONObject().put("email",address)) }
                verification(address, JSONObject(data).optString("detail","Si tu cuenta está pendiente, revisa tu correo."))
            }
        }
        view(R.id.google).setOnClickListener {
            view(R.id.pair).isVisible=true
            message("Elige una cuenta verificada de Google en el navegador. Genera el código de vinculación de Android y vuelve aquí.")
            browser("android")
        }
        view(R.id.pair).setOnClickListener { pair() }
        view(R.id.pair).isVisible=state?.getBoolean("pair")==true
        view(R.id.recover).setOnClickListener { browser("recuperar") }
        view(R.id.logoutAll).setOnClickListener {
            val account=store.user ?: return@setOnClickListener
            action {
                withContext(Dispatchers.IO){store.api.fetch("/auth/logout-all",account,JSONObject())}
                store.clear(applicationContext,account,false)
                startActivity(Intent(this@AccountActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
                finish()
            }
        }
        view(R.id.authSubmit).setOnClickListener { signIn() }
        password.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) { signIn(); true } else false
        }
        view(R.id.realTab).setOnClickListener { kind = Kind.REAL; history() }
        view(R.id.simTab).setOnClickListener { kind = Kind.SIMULATED; history() }
        view(R.id.refreshHistory).setOnClickListener { history() }
        view(R.id.logout).setOnClickListener { logout() }
        val prefs=com.example.vesmove.map.ThemeMap.preference(this)
        findViewById<Spinner>(R.id.mapMode).apply {
            adapter=ArrayAdapter(this@AccountActivity,android.R.layout.simple_spinner_dropdown_item,
                arrayOf("Automático · hora de Lima","Claro","Oscuro"))
            setSelection(prefs.getInt("theme",0))
            onItemSelectedListener=object:AdapterView.OnItemSelectedListener {
                override fun onItemSelected(parent:AdapterView<*>?,v:View?,position:Int,id:Long) {
                    prefs.edit().putInt("theme",position).apply()
                }
                override fun onNothingSelected(parent:AdapterView<*>?){}
            }
        }
        verify()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("simulated",kind==Kind.SIMULATED)
        outState.putBoolean("register",registering)
        outState.putBoolean("pair",view(R.id.pair).isVisible)
        super.onSaveInstanceState(outState)
    }

    private fun message(value: String = "") {
        status.text = value
        status.isVisible = value.isNotBlank()
    }

    private fun action(block:suspend ()->Unit) {
        busy(true)
        request=lifecycleScope.launch {
            try { block() } catch(e:Exception) {
                if(e is CancellationException) throw e
                message(if(e is ApiError)e.message.orEmpty() else "No se pudo conectar. Intenta nuevamente.")
            } finally { busy(false) }
        }
    }

    private fun browser(section:String) {
        try {
            val url=com.example.vesmove.config.ApiConfig.BASE_URL+"/#"+section
            startActivity(Intent(Intent.ACTION_VIEW,android.net.Uri.parse(url)))
        } catch(_:android.content.ActivityNotFoundException) { message("Abre la web de VesMove en tu navegador.") }
    }

    private fun pair() {
        val field=EditText(this).apply { hint="Código de 12 caracteres"; isSaveEnabled=false; isSingleLine=true }
        MaterialAlertDialogBuilder(this).setTitle("Conectar con la web").setView(field)
            .setNegativeButton("Cancelar",null).setPositiveButton("Conectar"){_,_->
                val code=field.text.toString().trim().uppercase().replace(" ","")
                action {
                    val result=withContext(Dispatchers.IO) {
                        store.api.fetch("/auth/mobile",null,JSONObject().put("code",code))
                    }
                    authenticated(store.install(applicationContext,Account.parse(JSONObject(result))))
                }
            }.show()
    }

    private fun busy(loading: Boolean) {
        listOf(R.id.authLogin,R.id.google,R.id.pair,R.id.resend,R.id.recover,R.id.logoutAll).forEach { view(it).isEnabled=!loading }
        view(R.id.accountBusy).isVisible = loading
        view(R.id.retryAccount).isVisible = false
        view(R.id.authSubmit).isEnabled = !loading
        view(R.id.authChange).isEnabled = !loading
    }

    private fun showLogin(error: String = "") {
        busy(false)
        view(R.id.historyPanel).isVisible = false
        view(R.id.logout).isVisible = false
        entries.removeAllViews()
        view(R.id.authPanel).isVisible = true
        view(R.id.profile).isVisible=false
        view(R.id.confirmPass).isVisible=registering
        findViewById<EditText>(R.id.confirmPass).text.clear()
        findViewById<TextView>(R.id.accessTitle).text="Acceso a VesMove"
        for((id,selected) in listOf(R.id.authLogin to !registering,R.id.authChange to registering)) {
            findViewById<Button>(id).apply {
                isSelected=selected
                backgroundTintList=ColorStateList.valueOf(getColor(if(selected) R.color.vm_accent else R.color.vm_selected))
                setTextColor(getColor(if(selected) R.color.vm_ink else R.color.vm_text))
            }
        }
        val title = if (registering) R.string.register else R.string.login
        findViewById<TextView>(R.id.authTitle).setText(title)
        findViewById<TextView>(R.id.authReason).setText(
            if (goal=="simulator" || goal=="demo") R.string.login_sim else R.string.login_help)
        view(R.id.authReason).isVisible=goal=="simulator" || goal=="demo"
        password.text.clear()
        message(error)
    }

    private fun failed(e: Exception, retry: () -> Unit) {
        if (e is CancellationException) throw e
        busy(false)
        val account = store.user
        if (e is ApiError && e.status == 401 && account != null) {
            lifecycleScope.launch {
                store.clear(applicationContext, account, false)
                showLogin("Sesión caducada. Vuelve a iniciar sesión.")
            }
            return
        }
        message(if (e is ApiError) e.message.orEmpty() else "No se pudo conectar al servidor de VesMove. Revisa tu conexión.")
        view(R.id.retryAccount).apply { isVisible = true; setOnClickListener { retry() } }
    }

    private fun verify() {
        busy(true)
        request = lifecycleScope.launch {
            try {
                val account = store.restore(applicationContext) ?: return@launch showLogin()
                view(R.id.logout).isVisible = true
                withContext(Dispatchers.IO) { store.api.fetch("/auth/session", account) }
                authenticated(account)
            } catch (e: Exception) { failed(e, ::verify) }
        }
    }

    private fun verification(address:String, detail:String) {
        registering=false
        showLogin(detail)
        email.setText(address)
        MaterialAlertDialogBuilder(this).setTitle("Revisa tu correo")
            .setMessage("$address\n\n$detail\n\nBusca también en spam. Después de confirmar, vuelve aquí e inicia sesión.")
            .setPositiveButton("Entendido",null)
            .setNegativeButton("Corregir correo") { _,_ -> registering=true; showLogin(); email.requestFocus() }
            .show()
    }

    private fun signIn() {
        if (!view(R.id.authSubmit).isEnabled) return
        WindowCompat.getInsetsController(window, password).hide(WindowInsetsCompat.Type.ime())
        val address = email.text.toString().trim()
        val secret = password.text.toString()
        if(registering && secret!=findViewById<EditText>(R.id.confirmPass).text.toString()){
            message("Las contraseñas deben coincidir."); return
        }
        if (address.isBlank() || secret.length < 8 || secret.isBlank()) {
            message("Escribe tu correo y una contraseña de al menos 8 caracteres.")
            return
        }
        message("Conectando con VesMove… Si el servidor estaba en pausa, puede tardar un minuto.")
        busy(true)
        request = lifecycleScope.launch {
            try {
                val account = store.signIn(applicationContext,address,secret,registering)
                password.text.clear()
                authenticated(account)
            } catch (e: Exception) {
                if(e is ApiError && e.status==202) {
                    verification(address,e.message.orEmpty())
                    return@launch
                }
                failed(e, ::signIn)
                view(R.id.retryAccount).isVisible = false
            }
        }
    }

    private fun authenticated(account: Account) {
        if(goal=="profile"){
            busy(false)
            message()
            view(R.id.authPanel).isVisible=false
            view(R.id.profile).isVisible=true
            view(R.id.logout).isVisible=true
            findViewById<TextView>(R.id.accessTitle).text="Mi perfil"
            val profile=findViewById<TextView>(R.id.profileInfo)
            profile.text=account.email
            action {
                val info=withContext(Dispatchers.IO) { JSONObject(store.api.fetch("/auth/session",account)) }
                if(info.optString("role")=="admin"){
                    val counts=withContext(Dispatchers.IO) { JSONObject(store.api.fetch("/auth/admin/summary",account)) }
                    profile.append("\nAdministrador · ${counts.getInt("accounts")} usuarios · ${counts.getInt("trips")} viajes")
                } else profile.append("\nUsuario")
            }
            return
        }
        if (goal != "history" && goal != "simHistory") {
            setResult(RESULT_OK, Intent().putExtra("goal",goal))
            finish()
            return
        }
        view(R.id.authPanel).isVisible = false
        findViewById<TextView>(R.id.accessTitle).text="Mi actividad"
        view(R.id.historyPanel).isVisible = true
        view(R.id.logout).isVisible = true
        findViewById<TextView>(R.id.identity).text = account.email
        history()
    }

    private fun logout() {
        val account = store.user ?: return showLogin()
        request?.cancel()
        view(R.id.logout).isVisible = false
        view(R.id.historyPanel).isVisible = false
        entries.removeAllViews()
        busy(true)
        message("Cerrando sesión…")
        lifecycleScope.launch {
            val revoked = withContext(NonCancellable) { store.clear(applicationContext,account,true) }
            Toast.makeText(applicationContext, if (revoked) "Sesión cerrada" else
                "Sesión cerrada en este dispositivo. El servidor no confirmó el cierre.", Toast.LENGTH_LONG).show()
            // No conservar origen, destino o simulación del correo anterior en la pila.
            startActivity(Intent(this@AccountActivity, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
            finish()
        }
    }

    private fun history(before: Long? = null) {
        val account = store.user ?: return showLogin()
        val selected = kind
        request?.cancel()
        busy(true)
        message()
        view(R.id.more).isVisible = false
        if (before == null) entries.removeAllViews()
        for ((id,key) in listOf(R.id.realTab to Kind.REAL, R.id.simTab to Kind.SIMULATED)) {
            findViewById<Button>(id).apply {
                isSelected = selected==key
                setTextColor(getColor(if (isSelected) R.color.vm_accent else R.color.vm_label))
                backgroundTintList = ColorStateList.valueOf(getColor(if (isSelected) R.color.vm_selected else R.color.vm_field))
            }
        }
        request = lifecycleScope.launch {
            try {
                val synced = store.flush(applicationContext,account)
                val data = withContext(Dispatchers.IO) { store.api.history(account, selected, before) }
                if (account !== store.user) return@launch showLogin()
                val items = data.getJSONArray("items")
                for (i in 0 until items.length()) addEntry(account,items.getJSONObject(i))
                busy(false)
                if (entries.isEmpty()) message(if (kind==Kind.REAL)
                    "Aún no hay rutas realizadas. Aparecerán aquí cuando finalices la navegación."
                    else "Aún no hay rutas simuladas. Completa una simulación para verla aquí.")
                if (!synced) message("Hay recorridos pendientes de sincronizar. Pulsa Actualizar para reintentar.")
                if (!data.isNull("next")) view(R.id.more).apply {
                    isVisible = true
                    setOnClickListener { history(data.getLong("next")) }
                }
            } catch (e: Exception) { failed(e) { history(before) } }
        }
    }

    private fun addEntry(account: Account, item: JSONObject) {
        val row = layoutInflater.inflate(R.layout.history_entry, entries, false)
        val date = Date(item.getLong("completed_at") * 1000)
        row.findViewById<TextView>(R.id.tripDate).text = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, java.util.Locale.forLanguageTag("es-PE")).format(date)
        val from = Place.parse(item.getJSONObject("origin"))
        val to = Place.parse(item.getJSONObject("destination"))
        row.findViewById<TextView>(R.id.points).text = getString(R.string.trip_points,from.name,to.name)
        val duration = DateUtils.formatElapsedTime(item.getDouble("duration_s").toLong())
        val source = if (item.getString("source")=="android") "Android" else "Web"
        row.findViewById<TextView>(R.id.metrics).text = getString(R.string.trip_metrics,item.getDouble("distance_m") / 1000, duration, source)
        row.findViewById<View>(R.id.reuse).apply {
            isVisible = goal=="history"
            setOnClickListener {
                if (account !== store.user) return@setOnClickListener showLogin()
                setResult(RESULT_OK, Intent().putExtra("goal",item.getString("kind"))
                    .putExtra("from",from.json().toString()).putExtra("to",to.json().toString()))
                finish()
            }
        }
        row.findViewById<View>(R.id.deleteTrip).setOnClickListener {
            MaterialAlertDialogBuilder(this).setTitle(R.string.delete_trip)
                .setMessage("También se eliminará del historial en tus otros dispositivos.")
                .setNegativeButton(R.string.cancel,null)
                .setPositiveButton("Eliminar") { _,_ ->
                    lifecycleScope.launch {
                        try {
                            withContext(Dispatchers.IO) {
                                store.api.fetch("/history/${item.getLong("id")}",account,JSONObject(),true)
                            }
                            if (account === store.user) history()
                        } catch (e: Exception) { failed(e) { history() } }
                    }
                }.show()
        }
        entries.addView(row)
    }
}

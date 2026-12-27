package com.example.vesmove.simulation

import com.google.android.material.dialog.MaterialAlertDialogBuilder
import android.content.Context
import com.example.vesmove.R
import android.widget.ScrollView
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

fun Context.chooseSchedule(state: SimulationManager.State, applySchedule: (SimulationManager.State) -> Unit) {
    val panel = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        val pad = (20 * resources.displayMetrics.density).toInt()
        setPadding(pad, pad, pad, pad)
    }
    val activo = android.widget.CheckBox(this).apply { setText(R.string.use_schedule); isChecked = true }
    val dias = arrayOf("laboral", "sabado", "domingo")
    val dia = android.widget.Spinner(this).apply {
        adapter = android.widget.ArrayAdapter(this@chooseSchedule, android.R.layout.simple_spinner_dropdown_item, arrayOf("Laborable", "Sábado", "Domingo"))
        setSelection(dias.indexOf(state.dia).coerceAtLeast(0))
    }
    val hora = android.widget.Spinner(this).apply {
        adapter = android.widget.ArrayAdapter(this@chooseSchedule, android.R.layout.simple_spinner_dropdown_item, Array(24) { "%02d:00".format(it) })
        setSelection(state.hora.coerceIn(0, 23))
    }
    panel.addView(activo)
    panel.addView(TextView(this).apply { setText(R.string.day_type) })
    panel.addView(dia)
    panel.addView(TextView(this).apply { setText(R.string.virtual_hour) })
    panel.addView(hora)
    panel.addView(TextView(this).apply { text = getString(R.string.experimental_segments,state.tramos) })
    MaterialAlertDialogBuilder(this).setTitle("Horario de simulación")
        .setView(ScrollView(this).apply { addView(panel) }).setNegativeButton("Cancelar", null)
        .setPositiveButton("Aplicar") { _, _ ->
            applySchedule(state.copy(
                activo = activo.isChecked,
                dia = dias[dia.selectedItemPosition],
                hora = hora.selectedItemPosition
            ))
        }.show()
}

fun Context.chooseSignal(count: Int, add: (Int, Int, Int) -> Unit) {
    val panel = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        val pad = (20 * resources.displayMetrics.density).toInt()
        setPadding(pad, pad, pad, pad)
    }
    val fields=listOf("Rojo" to "45", "Verde" to "35", "Amarillo" to "3").map { (name,value) ->
        panel.addView(TextView(this).apply { text=getString(R.string.signal_seconds,name) })
        EditText(this).apply { inputType=2; setText(value); panel.addView(this) }
    }
    MaterialAlertDialogBuilder(this).setTitle("Configurar semáforo virtual").setView(ScrollView(this).apply { addView(panel) })
        .setNegativeButton("Cancelar",null).setPositiveButton("Agregar") { _,_ ->
            val r=fields[0].text.toString().toIntOrNull(); val g=fields[1].text.toString().toIntOrNull(); val y=fields[2].text.toString().toIntOrNull()
            if(r==null||g==null||y==null||r !in 5..180||g !in 5..180||y !in 2..10||count>=100) {
                Toast.makeText(this,"Ciclos inválidos o límite alcanzado",Toast.LENGTH_LONG).show()
            } else {
                add(r, g, y)
            }
        }.show()
}

fun Context.chooseSpeed(route: TripPlan, cancel: () -> Unit, start: (Int) -> Unit) {
    val panel = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        val pad = (24 * resources.displayMetrics.density).toInt()
        setPadding(pad, pad / 2, pad, 0)
    }
    fun line(value: String, size: Float, color: Int) {
        panel.addView(TextView(this).apply {
            text = value
            textSize = size
            setTextColor(getColor(color))
        })
    }
    line("%.2f km · %.1f min".format(route.meters / 1000, route.total / 60), 20f, R.color.vm_accent)
    val source = if (route.local) "Estimación con mapa local" else "Estimación experimental"
    val signals = if (route.events.size == 1) "1 semáforo" else "${route.events.size} semáforos"
    line("$source · $signals en ruta", 14f, R.color.vm_label)
    line("\nVelocidad de reproducción", 16f, R.color.vm_text)
    val speeds = listOf(1, 5, 10, 50, 60, 100)
    val group = android.widget.RadioGroup(this)
    for (speed in speeds) {
        val button = android.widget.RadioButton(this).apply {
            id = android.view.View.generateViewId()
            tag = speed
            text = if (speed == 1) "Tiempo real" else "×$speed"
            minHeight = (48 * resources.displayMetrics.density).toInt()
        }
        group.addView(button)
        if (speed == 10) group.check(button.id)
    }
    panel.addView(group)
    MaterialAlertDialogBuilder(this)
        .setTitle("Ruta recomendada")
        .setView(ScrollView(this).apply { addView(panel) })
        .setNegativeButton("Cancelar") { _, _ -> cancel() }
        .setOnCancelListener { cancel() }
        .setPositiveButton("Iniciar") { _, _ ->
            start(group.findViewById<android.widget.RadioButton>(group.checkedRadioButtonId).tag as Int)
        }.show()
}

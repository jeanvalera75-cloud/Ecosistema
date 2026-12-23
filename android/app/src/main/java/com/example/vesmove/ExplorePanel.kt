package com.example.vesmove

import android.app.Activity
import android.content.res.ColorStateList
import android.view.View
import android.widget.*
import androidx.constraintlayout.widget.ConstraintLayout
import org.maplibre.android.geometry.LatLng

// Puntos de referencia de assets/vesmove_calles.json en el orden de avenue_names.
val pastorStart = LatLng(-12.208437, -76.9517118)
val pastorEnd = LatLng(-12.2310867, -76.9381724)

class ExplorePanel(private val activity: Activity, private val simulator: Boolean) {
    private fun view(id: Int) = activity.findViewById<View>(id)
    private val wide = activity.resources.configuration.screenWidthDp >= 720
    var exploring = false
        private set

    fun setup(onAvenue: (String, LatLng) -> Unit, onDemo: () -> Unit) {
        val planner = view(R.id.planner)
        if (wide) {
            val params = planner.layoutParams as ConstraintLayout.LayoutParams
            params.width = (320 * activity.resources.displayMetrics.density).toInt()
            params.horizontalBias = 0f
            params.bottomToTop = R.id.actions
            val tools = view(R.id.mapTools) as LinearLayout
            tools.orientation = LinearLayout.VERTICAL
            val toolParams = tools.layoutParams as ConstraintLayout.LayoutParams
            toolParams.topToTop = ConstraintLayout.LayoutParams.PARENT_ID
            toolParams.verticalBias = 0f
            tools.layoutParams = toolParams
            planner.layoutParams = params
            val actions = view(R.id.actions)
            val bar = actions.layoutParams as ConstraintLayout.LayoutParams
            bar.width = params.width
            bar.horizontalBias = 0f
            actions.layoutParams = bar
        }
        if (simulator) {
            view(R.id.mainTabs).visibility = View.GONE
            view(R.id.explore).visibility = View.GONE
            return
        }
        val list = view(R.id.avenues) as LinearLayout
        val toggle = view(R.id.avenueToggle) as Button
        fun expand(open: Boolean) {
            list.visibility = if (open) View.VISIBLE else View.GONE
            toggle.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0,
                if (open) R.drawable.vm_ic_minus else R.drawable.vm_ic_plus, 0)
        }
        toggle.setOnClickListener { expand(list.visibility != View.VISIBLE) }
        expand(wide)
        val positions = listOf(
            LatLng(-12.2184577, -76.9457235), LatLng(-12.2131886, -76.9367543),
            LatLng(-12.200507, -76.9444782), LatLng(-12.2158257, -76.940661),
            LatLng(-12.2236592, -76.9364314), LatLng(-12.2133248, -76.9299674)
        )
        activity.resources.getStringArray(R.array.avenue_names).forEachIndexed { i, name ->
            val row = activity.layoutInflater.inflate(R.layout.avenue, list, false) as TextView
            row.text = name
            row.setOnClickListener { onAvenue(name, positions[i]) }
            list.addView(row)
        }
        view(R.id.demo).setOnClickListener { onDemo() }
    }

    fun selectMap(show: Boolean) {
        if (simulator) return
        exploring = show
        view(R.id.explore).visibility = if (show) View.VISIBLE else View.GONE
        view(R.id.simPanelRutas).visibility = if (show) View.GONE else View.VISIBLE
        view(R.id.btnRuta).visibility = if (show) View.GONE else View.VISIBLE
        view(R.id.btnDestinoMapa).visibility = if (show) View.GONE else View.VISIBLE
        val input = view(R.id.etBuscar) as EditText
        input.setHint(if (show) R.string.street_search else R.string.destination)
        input.setPadding(if (show) (14 * activity.resources.displayMetrics.density).toInt() else 0, 0, 0, 0)
        (view(R.id.planner) as ScrollView).scrollTo(0, 0)
        for (id in listOf(R.id.mapTab, R.id.routeTab)) {
            val selected = (id == R.id.mapTab) == show
            val button = view(id) as Button
            button.isSelected = selected
            button.backgroundTintList = ColorStateList.valueOf(
                activity.getColor(if (selected) R.color.vm_selected else R.color.vm_ink)
            )
            button.setTextColor(activity.getColor(if (selected) R.color.vm_accent else R.color.vm_label))
        }
    }
}

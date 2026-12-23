package com.example.vesmove

// Activity independiente: instancia propia de mapa y motores.
class SimulatorActivity : MapActivity() {
    override val modoSimulador: Boolean get() = true
}

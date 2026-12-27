package com.example.vesmove

import androidx.lifecycle.ViewModel
import com.example.vesmove.model.RouteData
import com.example.vesmove.simulation.Playback

// Las geometrías grandes sobreviven a la rotación sin viajar en el Bundle.
class TripSession : ViewModel() {
    var route: RouteData? = null
    var playback: Playback? = null
    var journey: com.example.vesmove.account.Journey? = null
    var vehicles=1
    var both=false
    var kmh:Int?=null
    var reverse:Playback?=null
    var paused = false
    var pendingGPS = false
    var resumeNavigation = false
}

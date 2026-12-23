package com.example.vesmove.model

import org.maplibre.android.geometry.LatLng

data class SearchResult(val nombre: String, val direccion: String, val posicion: LatLng)

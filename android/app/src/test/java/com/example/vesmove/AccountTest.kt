package com.example.vesmove

import com.example.vesmove.account.*
import com.example.vesmove.simulation.TripPlan
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.maplibre.android.geometry.LatLng
import java.util.UUID

class AccountTest {
    private val from = Place("Pastor Sevilla · norte", LatLng(-12.208437,-76.9517118))
    private val to = Place("Pastor Sevilla · sur", LatLng(-12.2310867,-76.9381724))

    @Test fun stableIdAndNoCredentialsInPayload() {
        val account = Account(UUID.randomUUID().toString(),"a@example.com","secret",Long.MAX_VALUE)
        val trip = Journey(account,Kind.REAL,from,to,2950.0,1L)
        val body = trip.completed(0.1)
        assertEquals(trip.id, body.getString("client_id"))
        assertEquals(1.0, body.getDouble("duration_s"),0.0)
        assertEquals("real",body.getString("kind"))
        assertEquals(from,Place.parse(body.getJSONObject("origin")))
        assertEquals(to,Place.parse(body.getJSONObject("destination")))
        assertFalse(body.toString().contains(account.email))
        assertFalse(body.toString().contains(account.token))
        assertFalse(body.has("user_id"))
    }

    @Test fun authHeadersOnlyForPrivateEndpoints() {
        val api=VesApi("https://example.com")
        val account=Account("test","test@example.com","token",1L)
        assertFalse(account.valid)
        assertEquals("Bearer token",api.request("/simulation/status",account).header("Authorization"))
        assertNull(api.request("/auth/login",null,JSONObject()).header("Authorization"))
        assertEquals("android",api.request("/auth/register",null,JSONObject()).header("X-VesMove-Client"))
    }

    // Opt in only for a disposable API on this machine.
    @Test fun localApiSharesTripWithBrowserCookie() {
        val url = System.getenv("VESMOVE_TEST_URL")
        assumeTrue(url == "http://127.0.0.1:8765")
        val api = VesApi(url!!)
        val email = UUID.randomUUID().toString()+"@example.com"
        val password = UUID.randomUUID().toString()
        val phone = api.signIn(email,password,true)
        val other = api.signIn("other-$email",password,true)
        val credentials = JSONObject().put("email",email).put("password",password)
        val web = OkHttpClient()
        val login = api.request("/auth/login",null,credentials).newBuilder().removeHeader("X-VesMove-Client").build()
        val cookie = web.newCall(login).execute().use {
            assertTrue(it.isSuccessful)
            it.header("Set-Cookie")!!.substringBefore(";")
        }
        val selection = JSONObject().put("hora",7)
        api.fetch("/simulation/select",phone,selection)
        val request = JSONObject().put("origen",from.json()).put("destino",to.json())
        val route = TripPlan.parse(api.fetch("/simulation/trip",phone,request)).first()
        val trip = Journey(phone,Kind.SIMULATED,from,to,route.meters,0).completed(route.total)
        val id = api.fetch("/history",phone,trip)
        assertEquals(id,api.fetch("/history",phone,trip))
        val history = api.request("/history?kind=simulated",null).newBuilder()
            .removeHeader("X-VesMove-Client").header("Cookie",cookie).build()
        web.newCall(history).execute().use {
            val items = JSONObject(it.body!!.string()).getJSONArray("items")
            assertEquals(1,items.length())
            assertEquals(trip.getString("client_id"),items.getJSONObject(0).getString("client_id"))
        }
        assertEquals(0,api.history(other,Kind.SIMULATED).getJSONArray("items").length())
        assertEquals(0,api.history(phone,Kind.REAL).getJSONArray("items").length())
        api.fetch("/auth/logout",phone,JSONObject())
        assertEquals(401,assertThrows(ApiError::class.java) { api.fetch("/simulation/status",phone) }.status)
    }
}

package com.example.vesmove

import com.example.vesmove.search.LimaCatalog
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class LimaTest {
    private val catalog = LimaCatalog.parse(File("../../cloud/data/catalog/distritos-lima.geojson").readText())

    @Test fun allDistrictsAreAvailableOffline() {
        assertEquals((150101..150143).map { it.toString() }.toSet(),catalog.map { it.code }.toSet())
        for (d in catalog) {
            assertTrue(d.outline.size>3)
            assertEquals(d.outline.first(),d.outline.last())
            assertTrue(LimaCatalog.inArea(d.center.latitude,d.center.longitude))
            assertEquals(d.code,LimaCatalog.districts(catalog,d.name).first().second.distrito?.code)
        }
    }

    @Test fun coversAliasesAndAddressesWithoutChangingDistricts() {
        for ((text, code) in mapOf("Pueblo Libre" to "150121","Chosica" to "150118",
            "surco" to "150140","SJL" to "150132","VES" to "150142","Jesus Maria" to "150113",
            "Cercado de Lima" to "150101","Santa Anita" to "150137","Ancon" to "150102")) {
            assertEquals(code,LimaCatalog.districts(catalog,text).first().second.distrito?.code)
        }
        assertTrue(LimaCatalog.districts(catalog,"Av. Lima").isEmpty())
        assertTrue(LimaCatalog.districts(catalog,"Av. Larco, Miraflores").isEmpty())
    }

    @Test fun remoteResultsKeepAddressAndIgnoreOutsidePoints() {
        val json="""{"features":[
          {"geometry":{"type":"Point","coordinates":[-77.03,-12.12]},"properties":{"name":"Parque Kennedy","district":"Miraflores"}},
          {"geometry":{"type":"Point","coordinates":[-76.94,-12.21]},"properties":{"street":"Av. El Sol","housenumber":"120"}},
          {"geometry":{"type":"Point","coordinates":[-71.5,-16.4]},"properties":{"name":"Otro lugar"}}
        ]}"""
        val result=LimaCatalog.parsePhoton(json).map { it.second }
        assertEquals(listOf("Parque Kennedy","Av. El Sol 120"),result.map { it.nombre })
        assertEquals("Miraflores",result.first().direccion)
        assertEquals(-77.03,result.first().posicion.longitude,0.00001)
    }

    @Test fun metropolitanBasePreservesPastorSevilla() {
        val style=JSONObject(File("src/main/assets/map/style.json").readText())
        val sources=style.getJSONObject("sources")
        assertTrue(sources.has("ves"))
        assertEquals("raster",sources.getJSONObject("lima").getString("type"))
        assertTrue(sources.getJSONObject("lima").getJSONArray("tiles").getString(0).startsWith("https://"))
    }
}

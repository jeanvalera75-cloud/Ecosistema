import java.net.URI

plugins {
    alias(libs.plugins.android.application)
}

fun endpoint(property: String, defaultUrl: String): String {
    val value = providers.gradleProperty(property).getOrElse(defaultUrl).trimEnd('/')
    val uri = URI(value)
    require(uri.scheme == "https" && uri.host != null && uri.userInfo == null &&
        uri.query == null && uri.fragment == null) { "URL HTTPS inválida en $property" }
    return "\"$value\""
}

android {
    // Una sola copia del catálogo para la web, la API y el teléfono.
    sourceSets.getByName("main").assets.srcDir("../../cloud/data/catalog")
    buildFeatures { buildConfig = true }
    namespace = "com.example.vesmove"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        buildConfigField("String", "OSRM_URL", endpoint("vesmove.osrmUrl", "https://router.project-osrm.org"))
        buildConfigField("String", "TRAFFIC_URL", endpoint("vesmove.trafficUrl", "https://vesmove-ecosistema.onrender.com"))
        applicationId = "com.example.vesmove"
        minSdk = 26
        targetSdk = 37
        versionCode = 6
        versionName = "2.2"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        debug {
            // El modo USB solo se activa con -Pvesmove.local=true.
            val local = providers.gradleProperty("vesmove.local").orNull?.toBooleanStrict() ?: false
            manifestPlaceholders["vesmoveLabel"] = if (local) "VesMove local" else "VesMove 2.2"
            if (!local) applicationIdSuffix = ".online.v21"
            if (local) {
                buildConfigField("String", "TRAFFIC_URL", "\"http://127.0.0.1:8765\"")
            }
        }
        release {
            optimization {
                enable = true
                packageScope = setOf("androidx.**", "kotlin.**", "kotlinx.**")
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
}

dependencies {
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.constraintlayout)
    implementation(libs.androidx.core.ktx)
    implementation(libs.material)
    testImplementation(libs.junit)
    testImplementation("org.json:json:20240303")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.junit)


    implementation("org.maplibre.gl:android-sdk:11.13.5")
    implementation("com.google.android.gms:play-services-location:21.3.0")
}

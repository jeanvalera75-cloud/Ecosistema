package com.example.vesmove.account

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

/** Sesión y envíos pendientes cifrados en el dispositivo y excluidos de las copias. */
object AccountStore {
    val api = VesApi()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private val syncLock = Mutex()
    private const val ALIAS = "vesmove-private-v1"
    @Volatile private var current: Account? = null
    val user get() = current?.takeIf { it.valid }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return store.getKey(ALIAS, null) as? SecretKey ?: KeyGenerator
            .getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
                init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
                generateKey()
            }
    }

    private fun save(file: File, data: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD(file.name.toByteArray())
        val encrypted = cipher.iv + cipher.doFinal(data.toString().toByteArray())
        val atomic = AtomicFile(file)
        val out = atomic.startWrite()
        try {
            out.write(encrypted)
            atomic.finishWrite(out)
        } catch (e: Exception) {
            atomic.failWrite(out)
            throw e
        }
    }

    private fun read(file: File): JSONObject {
        val bytes = AtomicFile(file).readFully()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(file.name.toByteArray())
        return JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
    }

    private fun sessionFile(context: Context) = File(context.noBackupFilesDir, "account.bin")

    suspend fun restore(context: Context): Account? = withContext(Dispatchers.IO) {
        lock.withLock {
            val file = sessionFile(context)
            current = user ?: runCatching { Account.parse(read(file)) }.getOrNull()?.takeIf { it.valid }
            if (current == null) AtomicFile(file).delete()
            current
        }
    }

    suspend fun signIn(context: Context, email: String, password: String, register: Boolean) =
        withContext(Dispatchers.IO) {
            val account = api.signIn(email, password, register)
            install(context,account)
        }

    suspend fun install(context:Context, account:Account) = withContext(Dispatchers.IO) {
            lock.withLock {
                save(sessionFile(context), account.json())
                current = account
            }
            account
        }

    suspend fun clear(context: Context, account: Account, revoke: Boolean) = withContext(Dispatchers.IO) {
        lock.withLock {
            if (current === account) {
                current = null
                AtomicFile(sessionFile(context)).delete()
            }
        }
        !revoke || runCatching { api.fetch("/auth/logout", account, JSONObject()) }.isSuccess
    }

    // Envíos en el ámbito de la aplicación: un giro de pantalla no interrumpe el guardado.
    fun complete(context: Context, trip: Journey, seconds: Double, report: (String) -> Unit) {
        val app = context.applicationContext
        val body = trip.completed(seconds)
        scope.launch {
            val file = File(app.noBackupFilesDir, "${trip.owner.id}-${trip.id}.trip")
            val status = runCatching {
                lock.withLock { save(file, body) }
                if (flush(app, trip.owner)) "Recorrido guardado en tu historial"
                else "Guardado en el dispositivo. Se sincronizará al abrir tu historial."
            }.getOrElse { "No se pudo guardar el recorrido en este dispositivo" }
            withContext(Dispatchers.Main) { if (user === trip.owner) report(status) }
        }
    }

    suspend fun flush(context: Context, account: Account) = withContext(Dispatchers.IO) {
        syncLock.withLock {
            val files = context.noBackupFilesDir.listFiles().orEmpty()
                .filter { it.name.startsWith(account.id + "-") && it.extension == "trip" }
                .sortedBy { it.lastModified() }
            files.all { file ->
                if (user !== account) return@all false
                runCatching {
                    val payload = lock.withLock { read(file) }
                    api.fetch("/history", account, payload)
                    AtomicFile(file).delete()
                }.isSuccess
            }
        }
    }
}

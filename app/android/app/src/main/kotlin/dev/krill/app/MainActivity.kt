package dev.krill.app

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Log
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.Executors

private const val MAX_RAW_BYTES = 12_000_000

class MainActivity : FlutterActivity() {
    private val shareReader = Executors.newSingleThreadExecutor()
    private var shareChannel: MethodChannel? = null
    private var networkChannel: EventChannel? = null
    private var networkChanges: NetworkChanges? = null
    private var initialRequested = false
    private val pendingShares = mutableListOf<Intent>()

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val messenger = flutterEngine.dartExecutor.binaryMessenger
        val connectivity = requireNotNull(getSystemService(ConnectivityManager::class.java))
        networkChanges = NetworkChanges(connectivity)
        networkChannel = EventChannel(messenger, "dev.krill.app/network").also {
            it.setStreamHandler(networkChanges)
        }
        MethodChannel(
            messenger,
            "dev.krill.app/push",
        ).setMethodCallHandler { call, result ->
            if (call.method == "configured") {
                result.success(resources.getBoolean(R.bool.krill_push_enabled))
            } else {
                result.notImplemented()
            }
        }

        shareChannel = MethodChannel(
            messenger,
            "dev.krill.app/share",
        ).also { channel ->
            channel.setMethodCallHandler { call, result ->
                when {
                    call.method != "initial" -> result.notImplemented()
                    initialRequested -> result.success(null)
                    else -> {
                        initialRequested = true
                        val launchShare = intent
                        if (launchShare.action == Intent.ACTION_SEND) {
                            setIntent(Intent(Intent.ACTION_MAIN))
                        }
                        readShare(launchShare) { result.success(it) }
                        pendingShares.forEach(::deliverShare)
                        pendingShares.clear()
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action != Intent.ACTION_SEND) return
        if (initialRequested) deliverShare(intent) else pendingShares.add(intent)
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        networkChanges?.onCancel(null)
        networkChanges = null
        networkChannel?.setStreamHandler(null)
        networkChannel = null
        shareChannel?.setMethodCallHandler(null)
        shareChannel = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun onDestroy() {
        shareReader.shutdownNow()
        super.onDestroy()
    }

    private fun deliverShare(intent: Intent) = readShare(intent) { payload ->
        if (payload != null) shareChannel?.invokeMethod("shared", payload)
    }

    private fun readShare(intent: Intent, deliver: (Map<String, Any>?) -> Unit) {
        val channel = shareChannel
        shareReader.execute {
            val payload = try {
                sharePayload(intent)
            } catch (error: IOException) {
                Log.w("KrillShare", "Unable to read shared content", error)
                null
            } catch (error: RuntimeException) {
                Log.w("KrillShare", "Unable to access shared content", error)
                null
            }
            runOnUiThread {
                if (channel != null && shareChannel === channel) deliver(payload)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun sharePayload(intent: Intent): Map<String, Any>? {
        if (intent.action != Intent.ACTION_SEND) return null
        val stream = if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
        }
        if (stream?.scheme == "content") return filePayload(stream)
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: return null
        val name = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString().orEmpty()
        return mapOf("kind" to "text", "name" to name, "text" to text)
    }

    private fun filePayload(uri: Uri): Map<String, Any>? {
        val name = contentResolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        } ?: "shared-file"
        return contentResolver.openInputStream(uri)?.use { input ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val remaining = MAX_RAW_BYTES - output.size()
                val count = input.read(buffer, 0, minOf(buffer.size, remaining + 1))
                if (count < 0) break
                if (count > remaining) return mapOf("kind" to "too_large", "name" to name)
                output.write(buffer, 0, count)
            }
            mapOf("kind" to "file", "name" to name, "bytes" to output.toByteArray())
        }
    }
}

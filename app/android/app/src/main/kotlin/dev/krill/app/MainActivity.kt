package dev.krill.app

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            "dev.krill.app/push",
        ).setMethodCallHandler { call, result ->
            if (call.method == "configured") {
                result.success(resources.getBoolean(R.bool.krill_push_enabled))
            } else {
                result.notImplemented()
            }
        }
    }
}

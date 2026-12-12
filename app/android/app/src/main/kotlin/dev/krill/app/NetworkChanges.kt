package dev.krill.app

import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.os.Handler
import android.os.Looper
import io.flutter.plugin.common.EventChannel

internal class NetworkChanges(private val connectivity: ConnectivityManager) : EventChannel.StreamHandler {
    private var callback: ConnectivityManager.NetworkCallback? = null

    override fun onListen(arguments: Any?, events: EventChannel.EventSink) {
        onCancel(null)
        val watcher = object : ConnectivityManager.NetworkCallback() {
            override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) {
                if (callback === this) events.success(null)
            }

            override fun onLost(network: Network) {
                if (callback === this) events.success(null)
            }
        }
        connectivity.registerDefaultNetworkCallback(watcher, Handler(Looper.getMainLooper()))
        callback = watcher
    }

    override fun onCancel(arguments: Any?) {
        val watcher = callback ?: return
        callback = null
        connectivity.unregisterNetworkCallback(watcher)
    }
}

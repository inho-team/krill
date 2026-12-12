import Flutter
import Network
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private let networkChanges = NetworkChanges()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let networkChannel = FlutterEventChannel(
      name: "dev.krill.app/network",
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    networkChannel.setStreamHandler(networkChanges)
  }
}

private final class NetworkChanges: NSObject, FlutterStreamHandler {
  private var monitor: NWPathMonitor?

  func onListen(withArguments arguments: Any?, eventSink events: @escaping FlutterEventSink)
    -> FlutterError?
  {
    monitor?.cancel()
    let watcher = NWPathMonitor()
    monitor = watcher
    watcher.pathUpdateHandler = { [weak self, weak watcher] _ in
      if let watcher, self?.monitor === watcher {
        events(nil)
      }
    }
    watcher.start(queue: .main)
    return nil
  }

  func onCancel(withArguments arguments: Any?) -> FlutterError? {
    monitor?.cancel()
    monitor = nil
    return nil
  }
}

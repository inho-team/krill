import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  // Keeps timers and vsync unthrottled while the spike runs in the background.
  private var activity: NSObjectProtocol?

  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    self.contentViewController = flutterViewController
    setFrame(NSRect(origin: frame.origin, size: NSSize(width: 1280, height: 800)), display: true)
    center()

    RegisterGeneratedPlugins(registry: flutterViewController)
    activity = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiated, .latencyCritical], reason: "editor spike measurement")
    let channel = FlutterMethodChannel(
      name: "krill_editor_spike/window", binaryMessenger: flutterViewController.engine.binaryMessenger)
    channel.setMethodCallHandler { [weak self] call, reply in
      guard let self else { return reply(FlutterMethodNotImplemented) }
      switch call.method {
      case "visible":
        reply(self.occlusionState.contains(.visible))
      default:
        reply(FlutterMethodNotImplemented)
      }
    }

    super.awakeFromNib()
  }
}

import Cocoa
import FlutterMacOS
import ObjectiveC
import WebKit

class MainFlutterWindow: NSWindow {
  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    self.contentViewController = flutterViewController
    setFrame(NSRect(origin: frame.origin, size: NSSize(width: 1280, height: 800)), display: true)
    center()

    RegisterGeneratedPlugins(registry: flutterViewController)
    let channel = FlutterMethodChannel(
      name: "krill_spike/window", binaryMessenger: flutterViewController.engine.binaryMessenger)
    channel.setMethodCallHandler { [weak self] call, reply in
      guard let self else { return reply(FlutterMethodNotImplemented) }
      switch call.method {
      case "close":
        reply(nil)
        self.close()
      case "activate":
        self.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        reply(nil)
      case "focusWeb":
        let web = self.webView(in: self.contentView)
        self.makeFirstResponder(web)
        reply(nil)
      case "webProcesses":
        reply(self.webProcesses())
      case "captureWeb":
        guard let path = call.arguments as? String, let web = self.webView(in: self.contentView) else {
          return reply(FlutterError(code: "capture", message: "WebView is unavailable", details: nil))
        }
        web.takeSnapshot(with: nil) { image, error in
          guard let tiff = image?.tiffRepresentation,
                let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
            return reply(FlutterError(code: "capture", message: error?.localizedDescription, details: nil))
          }
          do {
            try png.write(to: URL(fileURLWithPath: path))
            reply(nil)
          } catch {
            reply(FlutterError(code: "capture", message: error.localizedDescription, details: nil))
          }
        }
      default:
        reply(FlutterMethodNotImplemented)
      }
    }

    super.awakeFromNib()
  }

  private func webView(in view: NSView?) -> WKWebView? {
    if let web = view as? WKWebView { return web }
    return view?.subviews.lazy.compactMap { self.webView(in: $0) }.first
  }

  private func webProcesses() -> [String: [Int]] {
    // WebKit's process pool SPI includes cached WebContent processes as well as visible views.
    let selectors = ["WebContent": "_webContentProcessInfo", "Networking": "_networkingProcessInfo",
                     "GPU": "_gpuProcessInfo"]
    return selectors.compactMapValues { name in
      let selector = NSSelectorFromString(name)
      guard let method = class_getClassMethod(WKProcessPool.self, selector) else { return nil }
      typealias Query = @convention(c) (AnyClass, Selector) -> Unmanaged<AnyObject>?
      let query = unsafeBitCast(method_getImplementation(method), to: Query.self)
      guard let value = query(WKProcessPool.self, selector)?.takeUnretainedValue() else { return [] }
      let infos = (value as? [NSObject]) ?? (value as? NSObject).map { [$0] } ?? []
      return infos.compactMap { info in
        guard info.responds(to: NSSelectorFromString("pid")) else { return nil }
        return (info.value(forKey: "pid") as? NSNumber)?.intValue
      }
    }
  }
}

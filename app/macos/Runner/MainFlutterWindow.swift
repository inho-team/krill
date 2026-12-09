import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    contentViewController = flutterViewController
    titleVisibility = .hidden
    titlebarAppearsTransparent = true
    styleMask.insert(.fullSizeContentView)
    minSize = NSSize(width: 720, height: 480)
    setContentSize(NSSize(width: 1280, height: 800))
    center()

    RegisterGeneratedPlugins(registry: flutterViewController)

    super.awakeFromNib()
    placeTrafficLights()
  }

  override func setFrame(_ frameRect: NSRect, display flag: Bool) {
    super.setFrame(frameRect, display: flag)
    placeTrafficLights()
  }

  private func placeTrafficLights() {
    guard let view = contentView, let first = standardWindowButton(.closeButton),
          let container = first.superview else { return }
    let target = container.convert(
      NSPoint(x: 12, y: view.bounds.maxY - 16 - first.frame.height), from: view)
    let shift = target.x - first.frame.minX
    let buttons: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
    for kind in buttons {
      guard let button = standardWindowButton(kind) else { continue }
      button.setFrameOrigin(NSPoint(x: button.frame.minX + shift, y: target.y))
    }
  }
}

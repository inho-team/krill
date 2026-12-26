// Test window for the measurements in screen-check.ts. Compile and run it on the device being viewed (Mac). It closes itself after the set time.
//   swiftc -O screen-motion.swift -o screen-motion && ./screen-motion [seconds, default 600]
// Top bar: blue ↔ red on each key press. Bottom bar: magenta if the Mac considers Shift pressed, otherwise green.
// In between, text scrolls at 60 fps so the screen keeps changing. Pressed keys and characters are not recorded anywhere.
import AppKit

final class MotionView: NSView {
  private var toggled = false
  private let start = CACurrentMediaTime()
  private let lines = (0..<60).map { "\($0) Smooth screen test The quick brown fox jumps 0123456789" }

  override var acceptsFirstResponder: Bool { true }
  override var isFlipped: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override func keyDown(with event: NSEvent) {
    if !event.isARepeat { toggled.toggle() }
  }

  @objc func tick() { needsDisplay = true }

  override func draw(_ dirty: NSRect) {
    NSColor.white.setFill()
    bounds.fill()
    let offset = CGFloat((CACurrentMediaTime() - start) * 600).truncatingRemainder(dividingBy: 1440)
    let style: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 15), .foregroundColor: NSColor.black]
    for i in 0..<120 {
      let y = CGFloat(i) * 24 - offset
      if y > 20, y < bounds.height {
        (lines[i % 60] as NSString).draw(at: NSPoint(x: 12, y: y), withAttributes: style)
      }
    }
    bar(y: 0, toggled ? .red : .blue)
    bar(y: bounds.height - 60, shiftHeld ? .magenta : .green)
  }

  /// The screen app sends the modifier state with each key, so the next character alone does not reveal a stuck Shift.
  /// So read the key state that macOS remembers directly.
  private var shiftHeld: Bool {
    let left: CGKeyCode = 56
    let right: CGKeyCode = 60
    return [left, right].contains {
      CGEventSource.keyState(.hidSystemState, key: $0) || CGEventSource.keyState(.combinedSessionState, key: $0)
    }
  }

  private func bar(y: CGFloat, _ color: NSColor) {
    color.setFill()
    NSRect(x: 0, y: y, width: bounds.width, height: 60).fill()
  }
}

let seconds = CommandLine.arguments.dropFirst().first.flatMap(Double.init) ?? 600
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let area = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 720)
let size = NSSize(width: min(760, area.width), height: min(700, area.height - 40))
let window = NSWindow(
  contentRect: NSRect(x: area.maxX - size.width, y: area.minY, width: size.width, height: size.height),
  styleMask: [.titled], backing: .buffered, defer: false)
let view = MotionView()
window.contentView = view
window.title = "Pitter screen test"
window.level = .floating
window.makeKeyAndOrderFront(nil)
window.makeFirstResponder(view)
app.activate(ignoringOtherApps: true)
let link = view.displayLink(target: view, selector: #selector(MotionView.tick))
link.add(to: .main, forMode: .common)
DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { exit(0) }
app.run()

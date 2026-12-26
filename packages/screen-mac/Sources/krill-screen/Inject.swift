import CoreGraphics
import KrillScreenCore

/// Posts the decided actions as macOS input. Without the Accessibility permission, macOS discards them.
struct Injector {
  let bounds: CGRect
  private let source = CGEventSource(stateID: .hidSystemState)

  init(bounds: CGRect) { self.bounds = bounds }

  func post(_ actions: [Action]) {
    for action in actions {
      switch action {
      case .mouse(let kind, let button, let x, let y, let clicks, let flags):
        let event = CGEvent(
          mouseEventSource: source, mouseType: eventType(kind, button),
          mouseCursorPosition: point(x: x, y: y, in: bounds), mouseButton: button == .left ? .left : .right)
        if kind != .move { event?.setIntegerValueField(.mouseEventClickState, value: Int64(clicks)) }
        send(event, flags)
      case .buttonUp(let button):
        guard let location = CGEvent(source: nil)?.location else { continue }
        send(
          CGEvent(
            mouseEventSource: source, mouseType: eventType(.up, button), mouseCursorPosition: location,
            mouseButton: button == .left ? .left : .right), [])
      case .wheel(let dx, let dy, let flags):
        // In the browser down and right are positive; in CGEvent up and left are positive.
        send(
          CGEvent(
            scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: -dy, wheel2: -dx, wheel3: 0), flags)
      case .key(let key, let down, let flags):
        send(CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: down), flags)
      case .text(let text):
        let units = Array(text.utf16)
        for down in [true, false] {
          let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
          event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
          // Clear the flags so held keys such as Cmd do not mix into the text.
          send(event, [])
        }
      }
    }
  }

  private func send(_ event: CGEvent?, _ flags: CGEventFlags) {
    event?.flags = flags
    event?.post(tap: .cghidEventTap)
  }
}

/// What macOS says is down now. Injected and real input may be recorded separately, so check both.
enum Pressed {
  private static let states: [CGEventSourceStateID] = [.hidSystemState, .combinedSessionState]

  static func modifiers() -> [CGKeyCode] {
    Keys.modifiers.filter { key in states.contains { CGEventSource.keyState($0, key: key) } }
  }

  static func buttons() -> Int {
    MouseButton.allCases.filter { button in
      states.contains { CGEventSource.buttonState($0, button: button == .left ? .left : .right) }
    }.reduce(0) { $0 | $1.rawValue }
  }
}

private func eventType(_ kind: MouseKind, _ button: MouseButton) -> CGEventType {
  switch (kind, button) {
  case (.move, _): .mouseMoved
  case (.drag, .left): .leftMouseDragged
  case (.drag, .right): .rightMouseDragged
  case (.down, .left): .leftMouseDown
  case (.down, .right): .rightMouseDown
  case (.up, .left): .leftMouseUp
  case (.up, .right): .rightMouseUp
  }
}

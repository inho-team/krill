import CoreGraphics
import KrillScreenCore

/// 정해진 동작을 macOS 입력으로 넣는다. 손쉬운 사용 권한이 없으면 macOS가 버린다.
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
        // 브라우저는 아래·오른쪽이 양수이고 CGEvent는 위·왼쪽이 양수다.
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
          // 눌러 둔 Cmd 같은 키가 글자에 섞이지 않게 비운다.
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

/// macOS가 지금 눌렸다고 하는 것. 넣은 입력과 실제 입력이 따로 기록될 수 있어 둘 다 본다.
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

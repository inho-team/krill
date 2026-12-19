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

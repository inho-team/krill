import CoreGraphics

/// Input sent by the viewer (ScreenInput in packages/protocol/src/screen.ts). Coordinates are ratios of the screen.
public enum Input: Equatable {
  case pointer(x: Double, y: Double, buttons: Int, clicks: Int)
  case wheel(dx: Double, dy: Double)
  case key(code: String, down: Bool, mods: Int)
  case text(String)
  case release
}

public enum MouseKind: Equatable { case move, drag, down, up }
public enum MouseButton: Int, CaseIterable { case left = 1, right = 2 }

/// The value just before it becomes a CGEvent.
public enum Action: Equatable {
  case mouse(MouseKind, MouseButton, x: Double, y: Double, clicks: Int, flags: CGEventFlags)
  /// Releases in place without moving the cursor.
  case buttonUp(MouseButton)
  case wheel(dx: Int32, dy: Int32, flags: CGEventFlags)
  case key(CGKeyCode, down: Bool, flags: CGEventFlags)
  /// Text split so each piece fits in one event.
  case text(String)
}

/// Remembers pressed keys and buttons so they can all be released at any time.
public struct InputState {
  /// UTF-16 length that fits safely in one CGEvent.
  private static let textLimit = 20

  /// In the order they were pressed.
  private var held: [CGKeyCode] = []
  private var buttons = 0
  private var pointer = (x: 0.0, y: 0.0, clicks: 1)
  private var sawPointer = false

  public init() {}

  /// pressed is the buttons macOS says are down. The previous app may have died while holding them, so only the first
  /// pointer input checks it.
  public mutating func apply(_ input: Input, pressed: @autoclosure () -> Int = 0) -> [Action] {
    switch input {
    case .pointer(let x, let y, let buttons, let clicks):
      if !sawPointer && buttons == 0 { self.buttons = pressed() }
      sawPointer = true
      pointer = (x, y, clicks)
      let changed = press(buttons)
      if !changed.isEmpty { return changed }
      guard let button = MouseButton.allCases.first(where: { buttons & $0.rawValue != 0 }) else {
        return [mouse(.move, .left)]
      }
      return [mouse(.drag, button)]
    case .wheel(let dx, let dy):
      let pixels = { (value: Double) in Int32(min(max(value, -2000), 2000).rounded()) }
      return [.wheel(dx: pixels(dx), dy: pixels(dy), flags: heldModifiers)]
    case .key(let code, let down, let mods):
      guard let key = Keys.virtualKey(code) else { return [] }
      if down {
        if !held.contains(key) { held.append(key) }
      } else {
        // Also release keys we never saw pressed. The previous app may have died while holding them.
        held.removeAll { $0 == key }
      }
      return [.key(key, down: down, flags: modifiers(mods).union(Keys.ownFlags(key)))]
    case .text(let text):
      return chunks(text, limit: Self.textLimit).map { .text($0) }
    case .release:
      return releaseAll()
    }
  }

  /// Releases all pressed keys and buttons. Empty if nothing is pressed.
  public mutating func releaseAll() -> [Action] {
    let keys = held.reversed().map { Action.key($0, down: false, flags: Keys.ownFlags($0)) }
    held = []
    return keys + press(0)
  }

  /// Of what macOS says is down, releases what this app did not press.
  public mutating func releaseLeftover(keys: [CGKeyCode], buttons: Int) -> [Action] {
    keys.filter { !held.contains($0) }.map { .key($0, down: false, flags: Keys.ownFlags($0)) }
      + MouseButton.allCases.filter { buttons & ~self.buttons & $0.rawValue != 0 }.map { .buttonUp($0) }
  }

  /// Updates the button state and returns actions only for the buttons that changed.
  private mutating func press(_ next: Int) -> [Action] {
    let changed = next ^ buttons
    buttons = next
    return MouseButton.allCases.filter { changed & $0.rawValue != 0 }
      .map { mouse(next & $0.rawValue != 0 ? .down : .up, $0) }
  }

  private func mouse(_ kind: MouseKind, _ button: MouseButton) -> Action {
    .mouse(kind, button, x: pointer.x, y: pointer.y, clicks: pointer.clicks, flags: heldModifiers)
  }

  /// Mouse input has no mods, so combinations such as Cmd+click come from the keys being held.
  private var heldModifiers: CGEventFlags {
    held.reduce(into: []) { $0.formUnion(Keys.modifier($1)) }
  }
}

/// 1 Shift, 2 Ctrl, 4 Alt, 8 Cmd
private func modifiers(_ mods: Int) -> CGEventFlags {
  var flags: CGEventFlags = []
  if mods & 1 != 0 { flags.insert(.maskShift) }
  if mods & 2 != 0 { flags.insert(.maskControl) }
  if mods & 4 != 0 { flags.insert(.maskAlternate) }
  if mods & 8 != 0 { flags.insert(.maskCommand) }
  return flags
}

/// Splits by character. Only a character longer than the limit is split, between its Unicode scalars.
private func chunks(_ text: String, limit: Int) -> [String] {
  var out: [String] = []
  var current = ""
  func add(_ piece: String) {
    if current.utf16.count + piece.utf16.count > limit, !current.isEmpty {
      out.append(current)
      current = ""
    }
    current += piece
  }
  for character in text {
    let piece = String(character)
    if piece.utf16.count <= limit { add(piece) } else { piece.unicodeScalars.forEach { add(String($0)) } }
  }
  if !current.isEmpty { out.append(current) }
  return out
}

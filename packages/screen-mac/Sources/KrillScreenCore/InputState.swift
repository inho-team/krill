import CoreGraphics

/// 보는 쪽이 보낸 입력(packages/protocol/src/screen.ts의 ScreenInput). 좌표는 화면에 대한 비율이다.
public enum Input: Equatable {
  case pointer(x: Double, y: Double, buttons: Int, clicks: Int)
  case wheel(dx: Double, dy: Double)
  case key(code: String, down: Bool, mods: Int)
  case text(String)
  case release
}

public enum MouseKind: Equatable { case move, drag, down, up }
public enum MouseButton: Int, CaseIterable { case left = 1, right = 2 }

/// CGEvent로 바꾸기 직전의 값.
public enum Action: Equatable {
  case mouse(MouseKind, MouseButton, x: Double, y: Double, clicks: Int, flags: CGEventFlags)
  /// 커서를 옮기지 않고 그 자리에서 뗀다.
  case buttonUp(MouseButton)
  case wheel(dx: Int32, dy: Int32, flags: CGEventFlags)
  case key(CGKeyCode, down: Bool, flags: CGEventFlags)
  /// 이벤트 하나에 들어갈 만큼 나눈 글자.
  case text(String)
}

/// 눌린 키와 버튼을 기억해, 언제든 모두 뗄 수 있게 한다.
public struct InputState {
  /// CGEvent 하나에 안전하게 넣을 수 있는 UTF-16 길이.
  private static let textLimit = 20

  /// 누른 순서대로.
  private var held: [CGKeyCode] = []
  private var buttons = 0
  private var pointer = (x: 0.0, y: 0.0, clicks: 1)
  private var sawPointer = false

  public init() {}

  /// pressed는 macOS가 눌렸다고 하는 버튼이다. 앞의 앱이 누른 채 죽었을 수 있어, 처음 받은 포인터에서만 본다.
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
        // 누른 적을 모르는 키도 뗀다. 앞의 앱이 누른 채 죽었을 수 있다.
        held.removeAll { $0 == key }
      }
      return [.key(key, down: down, flags: modifiers(mods).union(Keys.ownFlags(key)))]
    case .text(let text):
      return chunks(text, limit: Self.textLimit).map { .text($0) }
    case .release:
      return releaseAll()
    }
  }

  /// 눌린 키와 버튼을 모두 뗀다. 눌린 것이 없으면 비어 있다.
  public mutating func releaseAll() -> [Action] {
    let keys = held.reversed().map { Action.key($0, down: false, flags: Keys.ownFlags($0)) }
    held = []
    return keys + press(0)
  }

  /// macOS가 눌렸다고 하는 것 가운데 이 앱이 누르지 않은 것을 뗀다.
  public mutating func releaseLeftover(keys: [CGKeyCode], buttons: Int) -> [Action] {
    keys.filter { !held.contains($0) }.map { .key($0, down: false, flags: Keys.ownFlags($0)) }
      + MouseButton.allCases.filter { buttons & ~self.buttons & $0.rawValue != 0 }.map { .buttonUp($0) }
  }

  /// 버튼 상태를 바꾸고 달라진 버튼의 동작만 돌려준다.
  private mutating func press(_ next: Int) -> [Action] {
    let changed = next ^ buttons
    buttons = next
    return MouseButton.allCases.filter { changed & $0.rawValue != 0 }
      .map { mouse(next & $0.rawValue != 0 ? .down : .up, $0) }
  }

  private func mouse(_ kind: MouseKind, _ button: MouseButton) -> Action {
    .mouse(kind, button, x: pointer.x, y: pointer.y, clicks: pointer.clicks, flags: heldModifiers)
  }

  /// 마우스 입력에는 mods가 없어, 눌러 둔 키로 Cmd+클릭 같은 조합을 만든다.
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

/// 글자 단위로 나눈다. 한 글자가 한도보다 길 때만 그 안의 유니코드 스칼라 사이에서 나눈다.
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

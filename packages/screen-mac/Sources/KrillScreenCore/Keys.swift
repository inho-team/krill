import CoreGraphics

/// 브라우저의 `KeyboardEvent.code`(누른 위치)를 macOS 가상 키로 바꾼다.
public enum Keys {
  /// 표에 없는 키는 nil이다.
  public static func virtualKey(_ code: String) -> CGKeyCode? { codes[code] }

  /// 실제 자판이 이 키와 함께 붙이는 표시. 없으면 앱이 화살표나 기능 키로 알아보지 못할 수 있다.
  static func ownFlags(_ key: CGKeyCode) -> CGEventFlags {
    switch key {
    case 123...126: [.maskNumericPad, .maskSecondaryFn]
    case 65, 67, 69, 71, 75, 76, 78, 81...89, 91, 92: .maskNumericPad
    case 96...101, 103, 109, 111, 115...122: .maskSecondaryFn
    default: []
    }
  }

  /// 누르고 있는 동안만 듣는 수정 키. CapsLock은 켜고 끄는 키라 넣지 않는다.
  public static let modifiers: [CGKeyCode] = [56, 60, 59, 62, 58, 61, 55, 54]

  static func modifier(_ key: CGKeyCode) -> CGEventFlags {
    switch key {
    case 56, 60: .maskShift
    case 59, 62: .maskControl
    case 58, 61: .maskAlternate
    case 55, 54: .maskCommand
    default: []
    }
  }

  static let codes: [String: CGKeyCode] = [
    "KeyA": 0, "KeyS": 1, "KeyD": 2, "KeyF": 3, "KeyH": 4, "KeyG": 5, "KeyZ": 6, "KeyX": 7, "KeyC": 8, "KeyV": 9,
    "KeyB": 11, "KeyQ": 12, "KeyW": 13, "KeyE": 14, "KeyR": 15, "KeyY": 16, "KeyT": 17, "KeyO": 31, "KeyU": 32,
    "KeyI": 34, "KeyP": 35, "KeyL": 37, "KeyJ": 38, "KeyK": 40, "KeyN": 45, "KeyM": 46,
    "Digit1": 18, "Digit2": 19, "Digit3": 20, "Digit4": 21, "Digit6": 22, "Digit5": 23, "Digit9": 25, "Digit7": 26,
    "Digit8": 28, "Digit0": 29,
    "Equal": 24, "Minus": 27, "BracketRight": 30, "BracketLeft": 33, "Quote": 39, "Semicolon": 41, "Backslash": 42,
    "Comma": 43, "Slash": 44, "Period": 47, "Backquote": 50,
    "Enter": 36, "Tab": 48, "Space": 49, "Backspace": 51, "Escape": 53, "Delete": 117,
    "Home": 115, "End": 119, "PageUp": 116, "PageDown": 121,
    "ArrowLeft": 123, "ArrowRight": 124, "ArrowDown": 125, "ArrowUp": 126,
    "F1": 122, "F2": 120, "F3": 99, "F4": 118, "F5": 96, "F6": 97, "F7": 98, "F8": 100, "F9": 101, "F10": 109,
    "F11": 103, "F12": 111,
    "MetaRight": 54, "MetaLeft": 55, "ShiftLeft": 56, "CapsLock": 57, "AltLeft": 58, "ControlLeft": 59,
    "ShiftRight": 60, "AltRight": 61, "ControlRight": 62,
    "Lang1": 104, "Lang2": 102,  // 한영(가나 자리), 한자(영수 자리)
    "Numpad0": 82, "Numpad1": 83, "Numpad2": 84, "Numpad3": 85, "Numpad4": 86, "Numpad5": 87, "Numpad6": 88,
    "Numpad7": 89, "Numpad8": 91, "Numpad9": 92, "NumpadDecimal": 65, "NumpadMultiply": 67, "NumpadAdd": 69,
    "NumLock": 71, "NumpadDivide": 75, "NumpadEnter": 76, "NumpadSubtract": 78, "NumpadEqual": 81,
  ]
}

import CoreGraphics
import XCTest

@testable import KrillScreenCore

final class InputTests: XCTestCase {
  func testKeys() {
    XCTAssertEqual(Keys.virtualKey("KeyA"), 0)
    XCTAssertEqual(Keys.virtualKey("Enter"), 36)
    XCTAssertEqual(Keys.virtualKey("MetaLeft"), 55)
    XCTAssertEqual(Keys.virtualKey("Lang1"), 104)
    XCTAssertNil(Keys.virtualKey("없는 키"))
    // 한 식으로 더하면 느린 컴파일러가 형을 추론하지 못한다.
    let sides: [String] = ["Shift", "Control", "Alt", "Meta"]
    let numpad: [String] = ["Decimal", "Multiply", "Add", "Divide", "Enter", "Subtract", "Equal"]
    var added: [String] = ["Delete", "Home", "End", "PageUp", "PageDown", "CapsLock", "Lang2"]
    for n in 1...12 { added.append("F\(n)") }
    for n in 0...9 { added.append("Numpad\(n)") }
    for key in sides { added += ["\(key)Left", "\(key)Right"] }
    for key in numpad { added.append("Numpad\(key)") }
    for code in added { XCTAssertNotNil(Keys.virtualKey(code), code) }
    XCTAssertEqual(Set(Keys.codes.values).count, Keys.codes.count, "두 키가 같은 값을 쓰지 않는다")
  }

  func testKeyFlags() {
    var state = InputState()
    XCTAssertEqual(
      state.apply(.key(code: "KeyC", down: true, mods: 15)),
      [.key(8, down: true, flags: [.maskShift, .maskControl, .maskAlternate, .maskCommand])])
    XCTAssertEqual(state.apply(.key(code: "KeyC", down: false, mods: 0)), [.key(8, down: false, flags: [])])
    XCTAssertEqual(
      state.apply(.key(code: "ArrowUp", down: true, mods: 1)),
      [.key(126, down: true, flags: [.maskShift, .maskNumericPad, .maskSecondaryFn])])
    XCTAssertEqual(state.apply(.key(code: "F5", down: true, mods: 0)), [.key(96, down: true, flags: .maskSecondaryFn)])
    XCTAssertEqual(
      state.apply(.key(code: "Numpad1", down: true, mods: 0)), [.key(83, down: true, flags: .maskNumericPad)])
    XCTAssertEqual(state.apply(.key(code: "BrowserBack", down: true, mods: 0)), [])
    // 앞의 앱이 누른 채 죽었을 수 있다.
    XCTAssertEqual(
      state.apply(.key(code: "ShiftLeft", down: false, mods: 8)), [.key(56, down: false, flags: .maskCommand)],
      "누른 적을 모르는 키도 뗀다")
    XCTAssertEqual(state.apply(.key(code: "BrowserBack", down: false, mods: 0)), [])
  }

  func testFirstPointerReleasesLeftoverButtons() {
    var state = InputState()
    XCTAssertEqual(
      state.apply(.pointer(x: 0.5, y: 0.5, buttons: 0, clicks: 1), pressed: 3),
      [
        .mouse(.up, .left, x: 0.5, y: 0.5, clicks: 1, flags: []),
        .mouse(.up, .right, x: 0.5, y: 0.5, clicks: 1, flags: []),
      ])
    let move: [Action] = [.mouse(.move, .left, x: 0, y: 0, clicks: 1, flags: [])]
    XCTAssertEqual(
      state.apply(.pointer(x: 0, y: 0, buttons: 0, clicks: 1), pressed: 1), move, "그 뒤에 눌린 것은 앞에 앉은 사람의 것이다")

    var clean = InputState()
    XCTAssertEqual(clean.apply(.pointer(x: 0, y: 0, buttons: 0, clicks: 1), pressed: 0), move)

    var dragging = InputState()
    XCTAssertEqual(
      dragging.apply(.pointer(x: 0, y: 0, buttons: 1, clicks: 1), pressed: 1),
      [.mouse(.down, .left, x: 0, y: 0, clicks: 1, flags: [])])
  }

  func testReleaseLeftover() {
    var state = InputState()
    XCTAssertEqual(state.releaseLeftover(keys: [], buttons: 0), [])
    XCTAssertEqual(
      state.releaseLeftover(keys: [56, 55], buttons: 2),
      [.key(56, down: false, flags: []), .key(55, down: false, flags: []), .buttonUp(.right)])
    // 이 앱이 누른 것은 사용자가 누르고 있는 것이다.
    _ = state.apply(.key(code: "ShiftLeft", down: true, mods: 1))
    _ = state.apply(.pointer(x: 0, y: 0, buttons: 1, clicks: 1))
    XCTAssertEqual(state.releaseLeftover(keys: [56], buttons: 3), [.buttonUp(.right)])
    XCTAssertEqual(state.releaseAll().count, 2)
    XCTAssertFalse(Keys.modifiers.contains(57), "CapsLock은 눌린 것이 아니라 켜진 것이다")
    XCTAssertEqual(Keys.modifiers.count, 8)
  }

  func testReleaseAll() {
    var state = InputState()
    _ = state.apply(.key(code: "KeyA", down: true, mods: 0))
    _ = state.apply(.key(code: "KeyA", down: true, mods: 0))  // 누르고 있으면 거듭 온다
    _ = state.apply(.key(code: "ShiftLeft", down: true, mods: 1))
    _ = state.apply(.pointer(x: 0.5, y: 0.25, buttons: 1, clicks: 1))
    XCTAssertEqual(
      state.releaseAll(),
      [
        .key(56, down: false, flags: []),
        .key(0, down: false, flags: []),
        .mouse(.up, .left, x: 0.5, y: 0.25, clicks: 1, flags: []),
      ])
    XCTAssertEqual(state.releaseAll(), [])
  }

  func testReleaseInput() {
    var state = InputState()
    _ = state.apply(.pointer(x: 0, y: 0, buttons: 2, clicks: 1))
    XCTAssertEqual(state.apply(.release), [.mouse(.up, .right, x: 0, y: 0, clicks: 1, flags: [])])
    XCTAssertEqual(state.apply(.release), [])
  }

  func testDrag() {
    var state = InputState()
    XCTAssertEqual(
      state.apply(.pointer(x: 0.1, y: 0.1, buttons: 0, clicks: 1)),
      [.mouse(.move, .left, x: 0.1, y: 0.1, clicks: 1, flags: [])])
    XCTAssertEqual(
      state.apply(.pointer(x: 0.1, y: 0.1, buttons: 1, clicks: 2)),
      [.mouse(.down, .left, x: 0.1, y: 0.1, clicks: 2, flags: [])])
    XCTAssertEqual(
      state.apply(.pointer(x: 0.2, y: 0.3, buttons: 1, clicks: 2)),
      [.mouse(.drag, .left, x: 0.2, y: 0.3, clicks: 2, flags: [])])
    XCTAssertEqual(
      state.apply(.pointer(x: 0.2, y: 0.3, buttons: 0, clicks: 2)),
      [.mouse(.up, .left, x: 0.2, y: 0.3, clicks: 2, flags: [])])
  }

  func testBothButtonsAtOnce() {
    var state = InputState()
    XCTAssertEqual(
      state.apply(.pointer(x: 0, y: 0, buttons: 3, clicks: 1)),
      [
        .mouse(.down, .left, x: 0, y: 0, clicks: 1, flags: []),
        .mouse(.down, .right, x: 0, y: 0, clicks: 1, flags: []),
      ])
  }

  func testPointerCarriesHeldModifiers() {
    var state = InputState()
    _ = state.apply(.key(code: "MetaRight", down: true, mods: 8))
    XCTAssertEqual(
      state.apply(.pointer(x: 0, y: 0, buttons: 1, clicks: 1)),
      [.mouse(.down, .left, x: 0, y: 0, clicks: 1, flags: .maskCommand)])
    XCTAssertEqual(state.apply(.wheel(dx: 1.6, dy: -9999)), [.wheel(dx: 2, dy: -2000, flags: .maskCommand)])
  }

  func testText() {
    var state = InputState()
    XCTAssertEqual(state.apply(.text("안녕")), [.text("안녕")])
    XCTAssertEqual(state.apply(.text("")), [])
    let long = String(repeating: "a", count: 45)
    XCTAssertEqual(state.apply(.text(long)), [20, 20, 5].map { .text(String(repeating: "a", count: $0)) })
    // 20번째 자리에 걸린 이모지는 다음 묶음으로 넘긴다.
    let emoji = String(repeating: "a", count: 19) + "👍🏽b"
    XCTAssertEqual(state.apply(.text(emoji)), [.text(String(repeating: "a", count: 19)), .text("👍🏽b")])
    // 한 글자가 한도보다 길면 글자는 나누되 서로게이트 쌍은 나누지 않는다.
    let cluster = "e" + String(repeating: "\u{1D165}", count: 15)
    XCTAssertEqual(cluster.count, 1)
    let parts = state.apply(.text(cluster)).map { action -> String in
      guard case .text(let part) = action else { return "" }
      return part
    }
    XCTAssertTrue(parts.allSatisfy { $0.utf16.count <= 20 && !$0.isEmpty })
    XCTAssertEqual(parts.flatMap { Array($0.unicodeScalars) }, Array(cluster.unicodeScalars))
  }
}

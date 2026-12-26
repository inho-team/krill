import Foundation
import XCTest

@testable import KrillScreenCore

/// Uses the same bytes as packages/daemon/test/screen-wire.test.ts.
final class WireTests: XCTestCase {
  func testWire() throws {
    let all = Wire.encode(kind: 1, body: Data("{}".utf8)) + Wire.encode(kind: 2, body: Data(repeating: 7, count: 70_000))
    let split = WireReader()
    var got: [(kind: UInt8, body: Data)] = []
    for byte in all { got += try split.push(Data([byte])) }
    XCTAssertEqual(got.map(\.kind), [1, 2])
    XCTAssertEqual(got.map(\.body), [Data("{}".utf8), Data(repeating: 7, count: 70_000)])

    let joined = try WireReader().push(all)
    XCTAssertEqual(joined.map(\.kind), [1, 2])
    XCTAssertEqual(joined.map(\.body), got.map(\.body))
    XCTAssertThrowsError(try WireReader().push(Data([0xff, 0xff, 0xff, 0xff, 1])))
  }

  func testLengthCountsKind() {
    XCTAssertEqual([UInt8](Wire.encode(kind: 1, body: Data("{}".utf8))), [0, 0, 0, 3, 1, 0x7b, 0x7d])
  }

  func testRejectsZeroLengthAndUnknownKind() {
    XCTAssertThrowsError(try WireReader().push(Data([0, 0, 0, 0]))) { XCTAssertEqual($0 as? WireError, .length(0)) }
    XCTAssertThrowsError(try WireReader().push(Data([0, 0, 0, 1, 3]))) { XCTAssertEqual($0 as? WireError, .kind(3)) }
  }

  func testLimitIncludesKind() throws {
    let largest = Wire.encode(kind: 2, body: Data(count: Wire.maxBytes - 1))
    XCTAssertEqual(try WireReader().push(largest)[0].body.count, 8 * 1024 * 1024 - 1)
    // 8 MiB + 1
    XCTAssertThrowsError(try WireReader().push(Data([0x00, 0x80, 0x00, 0x01])))
  }

  /// Same as the 16-byte header in packages/protocol/src/device.ts.
  func testDeviceFrame() {
    let frame = Wire.deviceFrame(kind: 3, width: 1920, height: 1080, ptsMs: 1.5, data: Data([9]))
    XCTAssertEqual([UInt8](frame), [3, 0, 0x07, 0x80, 0x04, 0x38, 0, 0, 0x3f, 0xf8, 0, 0, 0, 0, 0, 0, 9])
  }

  func testMessage() throws {
    func decode(_ json: String) throws -> Message { try Message(json: Data(json.utf8)) }
    XCTAssertEqual(try decode(#"{"type":"start"}"#), .start)
    XCTAssertEqual(try decode(#"{"type":"keyframe"}"#), .keyframe)
    XCTAssertEqual(try decode(#"{"type":"request"}"#), .request)
    XCTAssertEqual(try decode(#"{"type":"hold","on":true}"#), .hold(true))
    XCTAssertEqual(
      try decode(#"{"type":"pointer","x":0.25,"y":1,"buttons":1,"clicks":2}"#),
      .input(.pointer(x: 0.25, y: 1, buttons: 1, clicks: 2)))
    XCTAssertEqual(try decode(#"{"type":"wheel","dx":-1.5,"dy":3}"#), .input(.wheel(dx: -1.5, dy: 3)))
    XCTAssertEqual(
      try decode(#"{"type":"key","code":"KeyA","down":true,"mods":9}"#), .input(.key(code: "KeyA", down: true, mods: 9)))
    XCTAssertEqual(try decode(#"{"type":"text","text":"안녕"}"#), .input(.text("안녕")))
    XCTAssertEqual(try decode(#"{"type":"release"}"#), .input(.release))
    XCTAssertThrowsError(try decode(#"{"type":"unknown"}"#))
    XCTAssertThrowsError(try decode(#"{"type":"hold"}"#))
    XCTAssertThrowsError(try decode("["))
  }
}

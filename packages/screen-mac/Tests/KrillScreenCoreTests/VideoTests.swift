import CoreGraphics
import Foundation
import XCTest

@testable import KrillScreenCore

final class VideoTests: XCTestCase {
  func testFit() {
    XCTAssertTrue(fit(width: 3840, height: 2160, maxWidth: 1920, maxHeight: 1080) == (1920, 1080))
    XCTAssertTrue(fit(width: 3456, height: 2234, maxWidth: 1920, maxHeight: 1080) == (1670, 1080))  // rounded down to even
    XCTAssertTrue(fit(width: 1280, height: 720, maxWidth: 1920, maxHeight: 1080) == (1280, 720))  // not enlarged
    XCTAssertTrue(fit(width: 1080, height: 1920, maxWidth: 1920, maxHeight: 1080) == (606, 1080))
    XCTAssertTrue(fit(width: 0, height: 0, maxWidth: 1920, maxHeight: 1080) == (0, 0))
  }

  func testPointStaysInside() {
    let bounds = CGRect(x: 100, y: 50, width: 1728, height: 1117)
    XCTAssertEqual(point(x: 0, y: 0, in: bounds), CGPoint(x: 100, y: 50))
    XCTAssertEqual(point(x: 1, y: 1, in: bounds), CGPoint(x: 1827, y: 1166))
    XCTAssertEqual(point(x: -1, y: 2, in: bounds), CGPoint(x: 100, y: 1166))
  }

  func testAnnexB() {
    let avcc = Data([0, 0, 0, 2, 0x65, 1, 0, 0, 0, 1, 0x41])
    XCTAssertEqual(annexB(avcc: avcc), Data([0, 0, 0, 1, 0x65, 1, 0, 0, 0, 1, 0x41]))
    XCTAssertEqual(annexB(avcc: avcc.dropFirst(6)), Data([0, 0, 0, 1, 0x41]))  // also reads a Data slice
    XCTAssertNil(annexB(avcc: Data([0, 0, 0, 3, 0x65, 1])))
    XCTAssertNil(annexB(avcc: Data([0, 0, 0, 1, 0x65, 0, 0])))
    XCTAssertNil(annexB(avcc: Data([0, 0, 0, 0])))
    XCTAssertNil(annexB(avcc: Data()))
  }

  func testGateEncodesOnlyNewPictures() {
    var gate = FrameGate(limit: 3)
    XCTAssertNil(gate.next(), "nothing captured yet")
    gate.captured()
    XCTAssertEqual(gate.next(), true, "the first frame is a keyframe")
    XCTAssertNil(gate.next(), "does not encode the same picture again")
    gate.captured()
    XCTAssertEqual(gate.next(), false)
  }

  func testGateKeyframeOnStillScreen() {
    var gate = streaming()
    XCTAssertNil(gate.next())
    gate.keyframe()
    XCTAssertEqual(gate.next(), true, "encodes the latest picture again even if the screen is still")
  }

  func testGateHold() {
    var gate = streaming()
    gate.hold(true)
    gate.captured()
    XCTAssertNil(gate.next())
    gate.hold(false)
    XCTAssertEqual(gate.next(), false, "dropped before encoding, so the chain continues")
    gate.hold(true)
    gate.hold(false)
    XCTAssertEqual(gate.next(), false, "sends the latest picture once even without a new one")
    XCTAssertNil(gate.next())
  }

  func testGateBoundsPending() {
    var gate = FrameGate(limit: 2)
    for _ in 0..<2 {
      gate.captured()
      XCTAssertNotNil(gate.next())
    }
    gate.captured()
    XCTAssertNil(gate.next(), "two are left in the encoder and the socket")
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    XCTAssertNil(gate.next(), "encoded but not yet written to the socket still counts")
    gate.sent()
    XCTAssertEqual(gate.next(), false, "when there is room, sends the latest picture instead of the dropped one")
  }

  func testGateResumesWithKeyAfterLoss() {
    var gate = streaming()
    for _ in 0..<2 {
      gate.captured()
      XCTAssertEqual(gate.next(), false)
    }
    XCTAssertFalse(gate.encoded(key: false, usable: false, asked: false), "lost an encoded frame")
    XCTAssertEqual(gate.next(), true)
    XCTAssertFalse(gate.encoded(key: false, usable: true, asked: false), "does not send a frame that depends on a lost one")
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    XCTAssertEqual(gate.next(), false, "does not request a keyframe twice")
  }

  func testGateAsksAgainWhenEncoderIgnoresKey() {
    var gate = streaming()
    gate.keyframe()
    XCTAssertEqual(gate.next(), true)
    XCTAssertTrue(gate.encoded(key: false, usable: true, asked: true), "a delta frame, so it can still be sent")
    gate.sent()
    XCTAssertEqual(gate.next(), true, "requests the keyframe again")
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    gate.sent()
    XCTAssertNil(gate.next())

    var first = FrameGate(limit: 3)
    first.captured()
    XCTAssertEqual(first.next(), true)
    XCTAssertFalse(first.encoded(key: false, usable: true, asked: true), "does not send a first frame that is not a keyframe")
    XCTAssertEqual(first.next(), true)
  }

  func testGateEncoderSkip() {
    var gate = streaming()
    gate.captured()
    XCTAssertEqual(gate.next(), false)
    gate.skipped(key: false)
    XCTAssertEqual(gate.next(), false, "encodes a picture the encoder skipped again")
    gate.skipped(key: false)
    gate.keyframe()
    XCTAssertEqual(gate.next(), true)
    gate.skipped(key: true)
    XCTAssertEqual(gate.next(), true, "requests a skipped keyframe again")
  }

  /// State after the first keyframe has been sent.
  private func streaming() -> FrameGate {
    var gate = FrameGate(limit: 3)
    gate.captured()
    XCTAssertEqual(gate.next(), true)
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    gate.sent()
    return gate
  }
}

import CoreGraphics
import Foundation
import XCTest

@testable import KrillScreenCore

final class VideoTests: XCTestCase {
  func testFit() {
    XCTAssertTrue(fit(width: 3840, height: 2160, maxWidth: 1920, maxHeight: 1080) == (1920, 1080))
    XCTAssertTrue(fit(width: 3456, height: 2234, maxWidth: 1920, maxHeight: 1080) == (1670, 1080))  // 짝수로 내림
    XCTAssertTrue(fit(width: 1280, height: 720, maxWidth: 1920, maxHeight: 1080) == (1280, 720))  // 키우지 않음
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
    XCTAssertEqual(annexB(avcc: avcc.dropFirst(6)), Data([0, 0, 0, 1, 0x41]))  // 잘라 낸 Data도 읽는다
    XCTAssertNil(annexB(avcc: Data([0, 0, 0, 3, 0x65, 1])))
    XCTAssertNil(annexB(avcc: Data([0, 0, 0, 1, 0x65, 0, 0])))
    XCTAssertNil(annexB(avcc: Data([0, 0, 0, 0])))
    XCTAssertNil(annexB(avcc: Data()))
  }

  func testGateEncodesOnlyNewPictures() {
    var gate = FrameGate(limit: 3)
    XCTAssertNil(gate.next(), "아직 캡처한 화면이 없다")
    gate.captured()
    XCTAssertEqual(gate.next(), true, "첫 장은 키프레임")
    XCTAssertNil(gate.next(), "같은 화면을 거듭 압축하지 않는다")
    gate.captured()
    XCTAssertEqual(gate.next(), false)
  }

  func testGateKeyframeOnStillScreen() {
    var gate = streaming()
    XCTAssertNil(gate.next())
    gate.keyframe()
    XCTAssertEqual(gate.next(), true, "화면이 멈춰 있어도 마지막 화면을 다시 압축한다")
  }

  func testGateHold() {
    var gate = streaming()
    gate.hold(true)
    gate.captured()
    XCTAssertNil(gate.next())
    gate.hold(false)
    XCTAssertEqual(gate.next(), false, "압축 전에 버렸으므로 이어진다")
    gate.hold(true)
    gate.hold(false)
    XCTAssertEqual(gate.next(), false, "새 화면이 없어도 마지막 화면을 한 번 보낸다")
    XCTAssertNil(gate.next())
  }

  func testGateBoundsPending() {
    var gate = FrameGate(limit: 2)
    for _ in 0..<2 {
      gate.captured()
      XCTAssertNotNil(gate.next())
    }
    gate.captured()
    XCTAssertNil(gate.next(), "압축기와 소켓에 둘이 남아 있다")
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    XCTAssertNil(gate.next(), "압축이 끝나도 소켓에 쓰기 전이면 남은 것이다")
    gate.sent()
    XCTAssertEqual(gate.next(), false, "자리가 나면 버린 화면 대신 최신 화면을 보낸다")
  }

  func testGateResumesWithKeyAfterLoss() {
    var gate = streaming()
    for _ in 0..<2 {
      gate.captured()
      XCTAssertEqual(gate.next(), false)
    }
    XCTAssertFalse(gate.encoded(key: false, usable: false, asked: false), "압축한 프레임을 잃었다")
    XCTAssertEqual(gate.next(), true)
    XCTAssertFalse(gate.encoded(key: false, usable: true, asked: false), "잃은 프레임에 기댄 프레임은 보내지 않는다")
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    XCTAssertEqual(gate.next(), false, "키프레임을 거듭 시키지 않는다")
  }

  func testGateAsksAgainWhenEncoderIgnoresKey() {
    var gate = streaming()
    gate.keyframe()
    XCTAssertEqual(gate.next(), true)
    XCTAssertTrue(gate.encoded(key: false, usable: true, asked: true), "이어지는 프레임이라 보낼 수는 있다")
    gate.sent()
    XCTAssertEqual(gate.next(), true, "키프레임은 다시 시킨다")
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    gate.sent()
    XCTAssertNil(gate.next())

    var first = FrameGate(limit: 3)
    first.captured()
    XCTAssertEqual(first.next(), true)
    XCTAssertFalse(first.encoded(key: false, usable: true, asked: true), "첫 장이 키프레임이 아니면 보내지 않는다")
    XCTAssertEqual(first.next(), true)
  }

  func testGateEncoderSkip() {
    var gate = streaming()
    gate.captured()
    XCTAssertEqual(gate.next(), false)
    gate.skipped(key: false)
    XCTAssertEqual(gate.next(), false, "압축기가 건너뛴 화면은 다시 압축한다")
    gate.skipped(key: false)
    gate.keyframe()
    XCTAssertEqual(gate.next(), true)
    gate.skipped(key: true)
    XCTAssertEqual(gate.next(), true, "건너뛴 키프레임은 다시 시킨다")
  }

  /// 첫 키프레임까지 보낸 상태.
  private func streaming() -> FrameGate {
    var gate = FrameGate(limit: 3)
    gate.captured()
    XCTAssertEqual(gate.next(), true)
    XCTAssertTrue(gate.encoded(key: true, usable: true, asked: true))
    gate.sent()
    return gate
  }
}

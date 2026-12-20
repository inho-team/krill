import XCTest

@testable import KrillScreenCore

final class DisplayWaitTests: XCTestCase {
  func testAwakeDisplayStartsAtOnce() {
    var wait = DisplayWait<String>(from: 100, asleep: false)
    XCTAssertEqual(wait.look("a", at: 100), .ready("a"))
  }

  func testDisplayThatWasAsleepSettlesFirst() {
    var wait = DisplayWait<String>(from: 100, asleep: true, limit: 10, settle: 1)
    XCTAssertEqual(wait.look("a", at: 100), .wait, "깨우자마자 켜졌다고 나와도 기다린다")
    XCTAssertEqual(wait.look("a", at: 101), .ready("a"))
  }

  func testWaitsUntilWokenDisplaySettles() {
    var wait = DisplayWait<String>(from: 100, asleep: false, limit: 10, settle: 1)
    XCTAssertEqual(wait.look(nil, at: 100), .wait)
    XCTAssertEqual(wait.look("작은 화면", at: 102), .wait)
    XCTAssertEqual(wait.look("a", at: 102.5), .wait, "크기가 바뀌면 다시 센다")
    XCTAssertEqual(wait.look(nil, at: 103), .wait, "잠깐 사라져도 다시 센다")
    XCTAssertEqual(wait.look("a", at: 103.5), .wait)
    XCTAssertEqual(wait.look("a", at: 104.4), .wait)
    XCTAssertEqual(wait.look("a", at: 104.5), .ready("a"))
  }

  func testGivesUpOnlyWhenDisplayStaysOff() {
    var off = DisplayWait<String>(from: 100, asleep: false, limit: 10, settle: 1)
    XCTAssertEqual(off.look(nil, at: 109.9), .wait)
    XCTAssertEqual(off.look(nil, at: 110), .timeout)

    var late = DisplayWait<String>(from: 100, asleep: false, limit: 10, settle: 1)
    XCTAssertEqual(late.look(nil, at: 100), .wait)
    XCTAssertEqual(late.look("a", at: 109.8), .wait)
    XCTAssertEqual(late.look("a", at: 110), .ready("a"), "켜졌으면 안정되기 전이라도 해 본다")
  }
}

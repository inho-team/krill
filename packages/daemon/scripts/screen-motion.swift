// screen-check.ts의 측정에 쓰는 시험 창. 보는 기기(맥)에서 컴파일해 띄운다. 정한 시간이 지나면 스스로 닫힌다.
//   swiftc -O screen-motion.swift -o screen-motion && ./screen-motion [초, 기본 600]
// 위 막대: 키를 누를 때마다 파랑 ↔ 빨강. 아래 막대: 맥이 Shift를 눌린 것으로 보면 자홍, 아니면 초록.
// 그 사이는 60fps로 글을 흘려 화면을 계속 바꾼다. 누른 키와 글자는 어디에도 남기지 않는다.
import AppKit

final class MotionView: NSView {
  private var toggled = false
  private let start = CACurrentMediaTime()
  private let lines = (0..<60).map { "\($0) 부드러운 화면 시험 The quick brown fox jumps 0123456789" }

  override var acceptsFirstResponder: Bool { true }
  override var isFlipped: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override func keyDown(with event: NSEvent) {
    if !event.isARepeat { toggled.toggle() }
  }

  @objc func tick() { needsDisplay = true }

  override func draw(_ dirty: NSRect) {
    NSColor.white.setFill()
    bounds.fill()
    let offset = CGFloat((CACurrentMediaTime() - start) * 600).truncatingRemainder(dividingBy: 1440)
    let style: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 15), .foregroundColor: NSColor.black]
    for i in 0..<120 {
      let y = CGFloat(i) * 24 - offset
      if y > 20, y < bounds.height {
        (lines[i % 60] as NSString).draw(at: NSPoint(x: 12, y: y), withAttributes: style)
      }
    }
    bar(y: 0, toggled ? .red : .blue)
    bar(y: bounds.height - 60, shiftHeld ? .magenta : .green)
  }

  /// 화면 앱은 키마다 조합 상태를 따로 적어 보내서, 다음 글자만 봐서는 남은 Shift를 알 수 없다.
  /// 그래서 macOS가 기억하는 키 상태를 직접 읽는다.
  private var shiftHeld: Bool {
    let left: CGKeyCode = 56
    let right: CGKeyCode = 60
    return [left, right].contains {
      CGEventSource.keyState(.hidSystemState, key: $0) || CGEventSource.keyState(.combinedSessionState, key: $0)
    }
  }

  private func bar(y: CGFloat, _ color: NSColor) {
    color.setFill()
    NSRect(x: 0, y: y, width: bounds.width, height: 60).fill()
  }
}

let seconds = CommandLine.arguments.dropFirst().first.flatMap(Double.init) ?? 600
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let area = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 720)
let size = NSSize(width: min(760, area.width), height: min(700, area.height - 40))
let window = NSWindow(
  contentRect: NSRect(x: area.maxX - size.width, y: area.minY, width: size.width, height: size.height),
  styleMask: [.titled], backing: .buffered, defer: false)
let view = MotionView()
window.contentView = view
window.title = "Pitter 화면 시험"
window.level = .floating
window.makeKeyAndOrderFront(nil)
window.makeFirstResponder(view)
app.activate(ignoringOtherApps: true)
let link = view.displayLink(target: view, selector: #selector(MotionView.tick))
link.add(to: .main, forMode: .common)
DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { exit(0) }
app.run()

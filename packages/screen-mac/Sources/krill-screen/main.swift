// Pitter 데몬이 launchd로 띄우는 화면 앱. 데몬의 소켓에 붙어 화면을 보내고 입력을 넣는다.
// 포트를 열지 않고, 소켓이 닫히면 눌린 키를 떼고 끝난다. 다시 띄우는 일은 데몬이 한다.
import AppKit
import IOKit.pwr_mgt
import KrillScreenCore

/// 화면 내용, 입력, 토큰은 넘기지 않는다.
func log(_ line: String) {
  let time = Date().formatted(.iso8601)
  FileHandle.standardError.write(Data("\(time) krill-screen: \(line)\n".utf8))
}

/// launchd가 이어 쓰는 기록 파일이 커졌으면 비운다. 앱이 자주 새로 뜨므로 뜰 때만 본다.
private func trimLog() {
  var info = stat()
  guard fstat(STDERR_FILENO, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size > 1_000_000 else { return }
  ftruncate(STDERR_FILENO, 0)
  lseek(STDERR_FILENO, 0, SEEK_SET)
}

private struct Auth: Encodable {
  let type = "auth"
  let token: String
}

private struct Hello: Encodable {
  let type = "hello"
  let v = 1
  let screen: Bool
  let input: Bool
  let width: Int
  let height: Int
}

/// 소켓, 캡처, 입력을 잇는다. 모든 상태는 queue에서만 만진다.
final class ScreenApp: NSObject, NSApplicationDelegate, @unchecked Sendable {
  private let queue = DispatchQueue(label: "dev.krill.screen", qos: .userInteractive)
  /// 시작하기 전에는 바뀔 수 있고, 캡처를 시작하면 바뀌지 않는다(바뀌면 끝난다).
  private var display = Display.main()
  private var injector: Injector
  private let link: Link
  private let token: String
  private var input = InputState()
  private var capture: Capture?
  /// 모니터가 켜지기를 기다리는 중.
  private var wake: DisplayWait<Display>?
  /// 캡처를 시작하기 전에 온 hold도 잃지 않게 둔다.
  private var held = false
  private var activity: NSObjectProtocol?
  private var signals: [DispatchSourceSignal] = []
  private var finished = false

  init(dir: URL, token: String) {
    self.token = token
    injector = Injector(bounds: display?.bounds ?? .zero)
    link = Link(path: dir.appending(path: "screen.sock").path(percentEncoded: false), queue: queue)
  }

  func run() {
    for number in [SIGTERM, SIGINT, SIGHUP] {
      signal(number, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: number, queue: queue)
      source.setEventHandler { self.finish() }
      source.resume()
      signals.append(source)
    }
    link.onOpen = { self.greet() }
    link.onMessage = { self.receive($0) }
    link.onClose = { self.finish($0) }
    link.open()
  }

  private func greet() {
    do {
      try link.send(json: Auth(token: token))
    } catch {
      return finish("데몬에 보낼 인사를 만들지 못했다")
    }
    sayHello()
  }

  /// 모니터가 꺼져 있으면 크기가 0일 수 있다. 시작할 때 달라졌으면 다시 보낸다.
  private func sayHello() {
    do {
      try link.send(
        json: Hello(
          screen: CGPreflightScreenCaptureAccess(), input: AXIsProcessTrusted(), width: display?.width ?? 0,
          height: display?.height ?? 0))
    } catch {
      finish("데몬에 보낼 인사를 만들지 못했다")
    }
  }

  private func receive(_ message: Message) {
    guard !finished else { return }
    switch message {
    case .start: start()
    case .keyframe: capture?.keyframe()
    case .hold(let on):
      held = on
      capture?.hold(on)
    case .input(let value): injector.post(input.apply(value, pressed: Pressed.buttons()))
    case .request: DispatchQueue.main.async { requestPermissions() }
    }
  }

  private func start() {
    guard capture == nil, wake == nil else { return }
    // 앞의 앱이 누른 채 죽고 보던 사람이 나갔으면 뗄 사람이 없다.
    injector.post(input.releaseLeftover(keys: Pressed.modifiers(), buttons: Pressed.buttons()))
    // 보는 동안 모니터가 저절로 꺼지지 않게 한다. 앱이 끝나면 풀린다.
    // 창이 없는 앱이라 그냥 두면 macOS가 타이머와 처리를 늦출 수 있다.
    activity = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiated, .latencyCritical, .idleDisplaySleepDisabled], reason: "화면 보내기")
    wake = DisplayWait(from: uptime(), asleep: awakeDisplay() == nil)
    var id = IOPMAssertionID(0)
    let status = IOPMAssertionDeclareUserActivity("krill Screen" as CFString, kIOPMUserActiveLocal, &id)
    if status != kIOReturnSuccess { log("모니터를 깨우지 못했다(\(status))") }
    waitForDisplay()
  }

  private func waitForDisplay() {
    guard !finished, wake != nil else { return }
    switch wake!.look(awakeDisplay(), at: uptime()) {
    case .wait: queue.asyncAfter(deadline: .now() + 0.1) { self.waitForDisplay() }
    case .timeout: finish("모니터가 켜지지 않았거나 찾지 못했다")
    case .ready(let found):
      wake = nil
      startCapture(found)
    }
  }

  private func startCapture(_ found: Display) {
    if found != display {
      display = found
      injector = Injector(bounds: found.bounds)
      sayHello()
    }
    let capture = Capture(
      display: found, queue: queue, send: { [link] in link.send($0, done: $1) }, fail: { self.finish($0) })
    self.capture = capture
    capture.hold(held)
    capture.start()
  }

  /// 눌린 것을 모두 떼고 끝난다. reason이 있으면 실패로 끝난다.
  private func finish(_ reason: String? = nil) {
    guard !finished else { return }
    finished = true
    injector.post(input.releaseAll())
    if let reason { log(reason) }
    // 바로 끝나면 방금 넣은 떼기 입력이 전달되지 않을 수 있다.
    queue.asyncAfter(deadline: .now() + 0.05) { exit(reason == nil ? 0 : 1) }
  }

  // ── NSApplicationDelegate(메인 스레드) ──

  /// 로그아웃이나 종료 요청. 끝내는 일은 finish가 한다.
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    queue.async { self.finish() }
    return .terminateLater
  }

  /// Dock 크기처럼 주 모니터와 상관없는 변화에도 불리므로 실제로 달라졌을 때만 끝난다.
  /// 캡처하기 전이면 끝나지 않는다. 시작할 때 모니터를 다시 찾는다.
  func applicationDidChangeScreenParameters(_ notification: Notification) {
    queue.async {
      if self.capture != nil, Display.main() != self.display { self.finish("모니터 구성이 바뀌었다") }
    }
  }
}

/// macOS의 허용 안내를 띄운다. 허용은 사용자가 직접 한다.
private func requestPermissions() {
  _ = CGRequestScreenCaptureAccess()
  _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
}

/// 켜져 있는 주 모니터.
private func awakeDisplay() -> Display? { Display.main().flatMap { CGDisplayIsAsleep($0.id) == 0 ? $0 : nil } }

private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }

private func quit(_ reason: String) -> Never {
  log(reason)
  exit(1)
}

trimLog()
private let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "--dir" else { quit("사용법: krill-screen --dir <데이터 폴더>") }
private let dir = URL(filePath: arguments[2], directoryHint: .isDirectory)
guard let token = try? String(contentsOf: dir.appending(path: "screen-token"), encoding: .utf8) else {
  quit("화면 토큰을 읽지 못했다")
}

// 화면 캡처와 모니터 변화 알림에는 앱 실행 루프가 필요하다.
private let app = ScreenApp(dir: dir, token: token)
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.delegate = app
app.run()
NSApplication.shared.run()

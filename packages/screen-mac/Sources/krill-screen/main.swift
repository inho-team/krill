// The screen app that the Pitter daemon starts through launchd. It connects to the daemon's socket, sends the screen
// and injects input.
// It opens no port, and when the socket closes it releases pressed keys and exits. Restarting it is the daemon's job.
import AppKit
import IOKit.pwr_mgt
import KrillScreenCore

/// Never pass screen contents, input or tokens.
func log(_ line: String) {
  let time = Date().formatted(.iso8601)
  FileHandle.standardError.write(Data("\(time) krill-screen: \(line)\n".utf8))
}

/// Empties the log file launchd appends to once it has grown large. The app restarts often, so this is checked only at
/// startup.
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

/// Connects the socket, capture and input. All state is touched only on queue.
final class ScreenApp: NSObject, NSApplicationDelegate, @unchecked Sendable {
  private let queue = DispatchQueue(label: "dev.krill.screen", qos: .userInteractive)
  /// May change before the start, but not once capture has started (the app exits if it does).
  private var display = Display.main()
  private var injector: Injector
  private let link: Link
  private let token: String
  private var input = InputState()
  private var capture: Capture?
  /// Waiting for the display to turn on.
  private var wake: DisplayWait<Display>?
  /// Keeps a hold that arrives before capture starts, so it is not lost.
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
      return finish("could not create the hello for the daemon")
    }
    sayHello()
  }

  /// The size may be 0 while the display is off. If it differs at the start, this is sent again.
  private func sayHello() {
    do {
      try link.send(
        json: Hello(
          screen: CGPreflightScreenCaptureAccess(), input: AXIsProcessTrusted(), width: display?.width ?? 0,
          height: display?.height ?? 0))
    } catch {
      finish("could not create the hello for the daemon")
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
    // If the previous app died while holding keys and the viewer left, nobody else will release them.
    injector.post(input.releaseLeftover(keys: Pressed.modifiers(), buttons: Pressed.buttons()))
    // Keeps the display from turning off by itself while someone is watching. Released when the app exits.
    // The app has no window, so otherwise macOS may delay its timers and processing.
    activity = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiated, .latencyCritical, .idleDisplaySleepDisabled], reason: "Sending the screen")
    wake = DisplayWait(from: uptime(), asleep: awakeDisplay() == nil)
    var id = IOPMAssertionID(0)
    let status = IOPMAssertionDeclareUserActivity("krill Screen" as CFString, kIOPMUserActiveLocal, &id)
    if status != kIOReturnSuccess { log("could not wake the display (\(status))") }
    waitForDisplay()
  }

  private func waitForDisplay() {
    guard !finished, wake != nil else { return }
    switch wake!.look(awakeDisplay(), at: uptime()) {
    case .wait: queue.asyncAfter(deadline: .now() + 0.1) { self.waitForDisplay() }
    case .timeout: finish("the display did not turn on or was not found")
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

  /// Releases everything pressed and exits. With a reason, it exits as a failure.
  private func finish(_ reason: String? = nil) {
    guard !finished else { return }
    finished = true
    injector.post(input.releaseAll())
    if let reason { log(reason) }
    // If it exits right away, the release input just posted may not be delivered.
    queue.asyncAfter(deadline: .now() + 0.05) { exit(reason == nil ? 0 : 1) }
  }

  // ── NSApplicationDelegate (main thread) ──

  /// A logout or quit request. finish does the exiting.
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    queue.async { self.finish() }
    return .terminateLater
  }

  /// Also called for changes unrelated to the main display, such as the Dock size, so exit only when it really changed.
  /// Before capture it does not exit. The display is looked up again at the start.
  func applicationDidChangeScreenParameters(_ notification: Notification) {
    queue.async {
      if self.capture != nil, Display.main() != self.display { self.finish("the display configuration changed") }
    }
  }
}

/// Shows the macOS permission prompts. The user grants them.
private func requestPermissions() {
  _ = CGRequestScreenCaptureAccess()
  _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
}

/// The main display, if it is on.
private func awakeDisplay() -> Display? { Display.main().flatMap { CGDisplayIsAsleep($0.id) == 0 ? $0 : nil } }

private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }

private func quit(_ reason: String) -> Never {
  log(reason)
  exit(1)
}

trimLog()
private let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "--dir" else { quit("usage: krill-screen --dir <data folder>") }
private let dir = URL(filePath: arguments[2], directoryHint: .isDirectory)
guard let token = try? String(contentsOf: dir.appending(path: "screen-token"), encoding: .utf8) else {
  quit("could not read the screen token")
}

// Screen capture and display change notifications need the app run loop.
private let app = ScreenApp(dir: dir, token: token)
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.delegate = app
app.run()
NSApplication.shared.run()

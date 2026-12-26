import Foundation
import KrillScreenCore
import Network

/// The daemon's local socket. The app connects first, and when it closes the app exits too. All callbacks run on queue.
final class Link: @unchecked Sendable {
  private let connection: NWConnection
  private let queue: DispatchQueue
  private let reader = WireReader()
  private var opened = false
  private var answered = false

  var onOpen: () -> Void = {}
  var onMessage: (Message) -> Void = { _ in }
  /// May be called more than once. reason is nil if it closed normally.
  var onClose: (_ reason: String?) -> Void = { _ in }

  init(path: String, queue: DispatchQueue) {
    connection = NWConnection(to: .unix(path: path), using: .tcp)
    self.queue = queue
  }

  func open() {
    connection.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        opened = true
        onOpen()
        receive()
      // If the socket is missing, NWConnection waits for it to appear. The daemon does the restarting, so do not wait.
      case .waiting, .failed: closed()
      default: break
      }
    }
    connection.start(queue: queue)
  }

  /// Does not wait for the send. done is called when the socket takes the data, so the caller counts what is left.
  func send(_ data: Data, done: @escaping () -> Void = {}) {
    connection.send(content: data, completion: .contentProcessed { error in if error == nil { done() } })
  }

  func send(json: some Encodable) throws {
    send(Wire.encode(kind: 1, body: try JSONEncoder().encode(json)))
  }

  private func receive() {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, ended, error in
      guard let self else { return }
      do {
        for packet in try reader.push(data ?? Data()) { handle(packet.kind, packet.body) }
      } catch {
        return onClose("the daemon sent a malformed packet")
      }
      if ended || error != nil { return closed() }
      receive()
    }
  }

  private func handle(_ kind: UInt8, _ body: Data) {
    answered = true
    guard kind == 1, let message = try? Message(json: body) else {
      // Do not log the content: it may hold pressed keys or typed text.
      return log("skipping a message from the daemon that could not be read")
    }
    onMessage(message)
  }

  private func closed() {
    if !opened { return onClose("could not connect to the daemon socket") }
    onClose(answered ? nil : "the daemon closed the connection without any instruction (the token does not match or the daemon stopped)")
  }
}

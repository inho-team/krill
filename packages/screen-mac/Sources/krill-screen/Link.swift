import Foundation
import KrillScreenCore
import Network

/// 데몬의 로컬 소켓. 앱이 먼저 붙고, 닫히면 앱도 끝난다. 콜백은 모두 queue에서 부른다.
final class Link: @unchecked Sendable {
  private let connection: NWConnection
  private let queue: DispatchQueue
  private let reader = WireReader()
  private var opened = false
  private var answered = false

  var onOpen: () -> Void = {}
  var onMessage: (Message) -> Void = { _ in }
  /// 한 번 이상 부를 수 있다. 정상으로 닫혔으면 reason이 nil이다.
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
      // 소켓이 없으면 생길 때까지 기다린다. 다시 띄우는 일은 데몬이 하므로 기다리지 않는다.
      case .waiting, .failed: closed()
      default: break
      }
    }
    connection.start(queue: queue)
  }

  /// 보내기를 기다리지 않는다. 소켓이 받아 가면 done을 부르므로, 남은 양은 부르는 쪽이 센다.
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
        return onClose("데몬이 보낸 묶음의 형식이 잘못됐다")
      }
      if ended || error != nil { return closed() }
      receive()
    }
  }

  private func handle(_ kind: UInt8, _ body: Data) {
    answered = true
    guard kind == 1, let message = try? Message(json: body) else {
      // 내용에는 누른 키나 글자가 있을 수 있어 남기지 않는다.
      return log("데몬이 보낸 메시지 하나를 읽지 못해 건너뛴다")
    }
    onMessage(message)
  }

  private func closed() {
    if !opened { return onClose("데몬 소켓에 붙지 못했다") }
    onClose(answered ? nil : "데몬이 지시 없이 연결을 닫았다(토큰이 맞지 않거나 데몬이 멈췄다)")
  }
}

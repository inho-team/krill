import Foundation

/// Packets exchanged with the daemon: [u32 BE length (including kind)][u8 kind][body]. Kind 1 is JSON, 2 is a device
/// frame.
/// Same format as packages/daemon/src/screen-module/wire.ts.
public enum Wire {
  static let lengthBytes = 4
  static let headerBytes = 5
  /// Limit for one packet, including the 1-byte kind.
  public static let maxBytes = 8 * 1024 * 1024

  /// body must be smaller than `maxBytes`.
  public static func encode(kind: UInt8, body: Data) -> Data {
    precondition(body.count < maxBytes, "screen packet is too large")
    var out = Data(capacity: headerBytes + body.count)
    out.appendBigEndian(UInt32(body.count + 1))
    out.append(kind)
    out.append(body)
    return out
  }

  /// Pitter device frame (packages/protocol/src/device.ts). Kind 2 is the config, 3 a keyframe, 4 a delta frame.
  public static func deviceFrame(kind: UInt8, width: Int, height: Int, ptsMs: Double, data: Data) -> Data {
    var out = Data(capacity: 16 + data.count)
    out.append(contentsOf: [kind, 0])
    out.appendBigEndian(UInt16(width))
    out.appendBigEndian(UInt16(height))
    out.appendBigEndian(UInt16(0))
    out.appendBigEndian(ptsMs.bitPattern)
    out.append(data)
    return out
  }
}

public enum WireError: Error, Equatable {
  case length(Int)
  case kind(UInt8)
}

public final class WireReader {
  private var buffer = Data()

  public init() {}

  /// Returns the packets that arrived in full. After a throw the boundaries are unknown, so the connection must be
  /// closed.
  public func push(_ chunk: Data) throws -> [(kind: UInt8, body: Data)] {
    buffer.append(chunk)
    var packets: [(kind: UInt8, body: Data)] = []
    var at = buffer.startIndex
    while buffer.endIndex - at >= Wire.lengthBytes {
      let length = buffer[at..<(at + Wire.lengthBytes)].reduce(0) { $0 << 8 | Int($1) }
      guard length >= 1, length <= Wire.maxBytes else { throw WireError.length(length) }
      guard buffer.endIndex - at >= Wire.headerBytes else { break }
      let kind = buffer[at + Wire.lengthBytes]
      guard kind == 1 || kind == 2 else { throw WireError.kind(kind) }
      let end = at + Wire.lengthBytes + length
      guard buffer.endIndex >= end else { break }
      packets.append((kind, Data(buffer[(at + Wire.headerBytes)..<end])))
      at = end
    }
    if at > buffer.startIndex { buffer = Data(buffer[at...]) }
    return packets
  }
}

/// JSON the daemon sends to the app.
public enum Message: Equatable {
  case start, keyframe, request
  case hold(Bool)
  case input(Input)

  public init(json: Data) throws {
    self = try JSONDecoder().decode(Message.self, from: json)
  }
}

extension Message: Decodable {
  private enum Key: CodingKey { case type, on, x, y, buttons, clicks, dx, dy, code, down, mods, text }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Key.self)
    func get<T: Decodable>(_ key: Key) throws -> T { try c.decode(T.self, forKey: key) }
    switch try get(.type) as String {
    case "start": self = .start
    case "keyframe": self = .keyframe
    case "request": self = .request
    case "hold": self = .hold(try get(.on))
    case "pointer":
      self = .input(.pointer(x: try get(.x), y: try get(.y), buttons: try get(.buttons), clicks: try get(.clicks)))
    case "wheel": self = .input(.wheel(dx: try get(.dx), dy: try get(.dy)))
    case "key": self = .input(.key(code: try get(.code), down: try get(.down), mods: try get(.mods)))
    case "text": self = .input(.text(try get(.text)))
    case "release": self = .input(.release)
    default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "unknown message")
    }
  }
}

extension Data {
  fileprivate mutating func appendBigEndian<T: FixedWidthInteger>(_ value: T) {
    Swift.withUnsafeBytes(of: value.bigEndian) { append(contentsOf: $0) }
  }
}

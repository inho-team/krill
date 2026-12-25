import Foundation

/// 데몬과 주고받는 묶음: [u32 BE 길이(종류 포함)][u8 종류][내용]. 종류 1은 JSON, 2는 기기 프레임.
/// packages/daemon/src/screen-module/wire.ts와 같은 형식이다.
public enum Wire {
  static let lengthBytes = 4
  static let headerBytes = 5
  /// 종류 1바이트를 포함한 한 묶음의 한도.
  public static let maxBytes = 8 * 1024 * 1024

  /// body는 `maxBytes`보다 작아야 한다.
  public static func encode(kind: UInt8, body: Data) -> Data {
    precondition(body.count < maxBytes, "화면 묶음이 너무 크다")
    var out = Data(capacity: headerBytes + body.count)
    out.appendBigEndian(UInt32(body.count + 1))
    out.append(kind)
    out.append(body)
    return out
  }

  /// Pitter 기기 프레임(packages/protocol/src/device.ts). 종류 2는 설정, 3은 키프레임, 4는 이어지는 프레임.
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

  /// 다 온 묶음을 돌려준다. 던진 뒤에는 경계를 알 수 없으므로 연결을 닫아야 한다.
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

/// 데몬이 앱에 보내는 JSON.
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
    default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "모르는 메시지")
    }
  }
}

extension Data {
  fileprivate mutating func appendBigEndian<T: FixedWidthInteger>(_ value: T) {
    Swift.withUnsafeBytes(of: value.bigEndian) { append(contentsOf: $0) }
  }
}

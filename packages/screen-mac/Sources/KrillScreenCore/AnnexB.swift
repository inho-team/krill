import Foundation

public let startCode = Data([0, 0, 0, 1])

/// Converts VideoToolbox AVCC (4-byte length + NAL) to the start code format. nil if the lengths do not add up or it is
/// empty.
public func annexB(avcc: Data) -> Data? {
  guard !avcc.isEmpty else { return nil }
  var out = Data(capacity: avcc.count)
  var rest = avcc
  while !rest.isEmpty {
    guard rest.count > 4 else { return nil }
    let length = rest.prefix(4).reduce(0) { $0 << 8 | Int($1) }
    rest = rest.dropFirst(4)
    guard length > 0, length <= rest.count else { return nil }
    out += startCode
    out += rest.prefix(length)
    rest = rest.dropFirst(length)
  }
  return out
}

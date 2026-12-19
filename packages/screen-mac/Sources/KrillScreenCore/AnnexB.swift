import Foundation

public let startCode = Data([0, 0, 0, 1])

/// VideoToolbox의 AVCC(4바이트 길이 + NAL)를 시작 코드 형식으로 바꾼다. 길이가 맞지 않거나 비었으면 nil.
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

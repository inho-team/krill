/// 언제 마지막 화면을 압축할지 정한다. 압축기와 소켓에 남은 프레임이 한도를 넘지 않게, 밀리면 압축 전에 버린다.
/// 압축 전에 버린 화면은 참조가 끊기지 않는다. 압축한 뒤에 잃으면 다음 키프레임까지 보내지 않는다.
public struct FrameGate {
  private let limit: Int
  private var hasPicture = false
  /// 마지막 화면을 아직 보내지 않았다.
  private var fresh = false
  private var needKey = true
  private var held = false
  private var inFlight = 0
  /// 다음 이어지는 프레임을 받는 쪽이 풀 수 있다.
  private var chained = false

  public init(limit: Int) { self.limit = limit }

  public mutating func captured() {
    hasPicture = true
    fresh = true
  }

  public mutating func keyframe() { needKey = true }

  /// 풀리면 버린 사이의 마지막 화면을 한 번 보낸다.
  public mutating func hold(_ on: Bool) {
    if held && !on { fresh = true }
    held = on
  }

  /// 지금 마지막 화면을 압축해야 하면 키프레임으로 할지를, 아니면 nil을 준다. 값을 받으면 반드시 압축한다.
  public mutating func next() -> Bool? {
    guard hasPicture, !held, inFlight < limit, fresh || needKey else { return nil }
    let key = needKey
    fresh = false
    needKey = false
    inFlight += 1
    return key
  }

  /// 압축이 끝났다. asked는 키프레임을 시켰는지다. 보내도 되면 true이고, 보낸 뒤 `sent()`를 부른다.
  public mutating func encoded(key: Bool, usable: Bool, asked: Bool) -> Bool {
    // 주기 키프레임이 없어, 시킨 것이 나오지 않았으면 다시 시켜야 한다.
    if asked && !key { needKey = true }
    if usable && (key || chained) {
      chained = true
      return true
    }
    inFlight -= 1
    fresh = true
    // 이미 끊긴 뒤라면 키프레임을 시켜 두었다.
    if chained || key { needKey = true }
    chained = false
    return false
  }

  /// 소켓이 프레임을 받아 갔다.
  public mutating func sent() { inFlight -= 1 }

  /// 압축기가 프레임을 내지 않고 건너뛰었다. 참조는 끊기지 않는다.
  public mutating func skipped(key: Bool) {
    inFlight -= 1
    fresh = true
    if key { needKey = true }
  }
}

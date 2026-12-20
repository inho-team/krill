/// 깨운 모니터를 언제 캡처할지 정한다. 시각은 초 단위다.
/// 깨어나는 중에는 모니터가 사라졌다 나타나거나 크기가 바뀔 수 있어, 한 번이라도 기다렸으면 같은 모습이 이어질 때까지 본다.
public struct DisplayWait<Display: Equatable> {
  public enum Step {
    case wait, timeout
    case ready(Display)
  }

  private let start: Double
  private let limit: Double
  private let settle: Double
  private var waited: Bool
  private var seen: (display: Display, since: Double)?

  /// asleep은 깨우기를 요청하기 전에 꺼져 있었는지다. 요청하면 켜지기 전에도 켜졌다고 나올 수 있다.
  public init(from start: Double, asleep: Bool, limit: Double = 10, settle: Double = 1) {
    self.start = start
    waited = asleep
    self.limit = limit
    self.settle = settle
  }

  /// awake는 켜져 있는 주 모니터. 꺼져 있거나 찾지 못했으면 nil이다.
  public mutating func look(_ awake: Display?, at now: Double) -> Step {
    if let awake {
      if !waited { return .ready(awake) }
      if seen?.display != awake { seen = (awake, now) }
      if let seen, now - seen.since >= settle { return .ready(awake) }
    } else {
      seen = nil
    }
    waited = true
    guard now - start >= limit else { return .wait }
    // 켜지기는 했으면 모습이 계속 바뀌더라도 해 본다.
    return awake.map { .ready($0) } ?? .timeout
  }
}

extension DisplayWait.Step: Equatable {}

/// Decides when to capture a display that was just woken. Times are in seconds.
/// While waking, the display may disappear and come back or change size, so after any wait at all, watch until it stays
/// the same.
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

  /// asleep is whether the display was off before the wake request. After the request it can be reported as on before
  /// it is.
  public init(from start: Double, asleep: Bool, limit: Double = 10, settle: Double = 1) {
    self.start = start
    waited = asleep
    self.limit = limit
    self.settle = settle
  }

  /// awake is the main display that is on. nil if it is off or was not found.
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
    // If it did turn on, try even though it keeps changing.
    return awake.map { .ready($0) } ?? .timeout
  }
}

extension DisplayWait.Step: Equatable {}

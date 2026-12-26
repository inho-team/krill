/// Decides when to encode the latest picture. When behind, it drops pictures before encoding, so the frames left in the
/// encoder and the socket stay within the limit.
/// Dropping a picture before encoding does not break references. If one is lost after encoding, nothing is sent until
/// the next keyframe.
public struct FrameGate {
  private let limit: Int
  private var hasPicture = false
  /// The latest picture has not been sent yet.
  private var fresh = false
  private var needKey = true
  private var held = false
  private var inFlight = 0
  /// The receiver can decode the next delta frame.
  private var chained = false

  public init(limit: Int) { self.limit = limit }

  public mutating func captured() {
    hasPicture = true
    fresh = true
  }

  public mutating func keyframe() { needKey = true }

  /// On release, sends the latest of the dropped pictures once.
  public mutating func hold(_ on: Bool) {
    if held && !on { fresh = true }
    held = on
  }

  /// If the latest picture must be encoded now, returns whether to make it a keyframe, otherwise nil. A caller that
  /// gets a value must encode.
  public mutating func next() -> Bool? {
    guard hasPicture, !held, inFlight < limit, fresh || needKey else { return nil }
    let key = needKey
    fresh = false
    needKey = false
    inFlight += 1
    return key
  }

  /// Encoding finished. asked is whether a keyframe was requested. true means it may be sent; call `sent()` after
  /// sending.
  public mutating func encoded(key: Bool, usable: Bool, asked: Bool) -> Bool {
    // There are no periodic keyframes, so if the requested one did not come out, it must be requested again.
    if asked && !key { needKey = true }
    if usable && (key || chained) {
      chained = true
      return true
    }
    inFlight -= 1
    fresh = true
    // If the chain was already broken, a keyframe has been requested.
    if chained || key { needKey = true }
    chained = false
    return false
  }

  /// The socket took the frame.
  public mutating func sent() { inFlight -= 1 }

  /// The encoder skipped the picture without producing a frame. References are not broken.
  public mutating func skipped(key: Bool) {
    inFlight -= 1
    fresh = true
    if key { needKey = true }
  }
}

import AppKit
import KrillScreenCore
@preconcurrency import ScreenCaptureKit
import VideoToolbox

/// The main display. Coordinates are in points and the capture size is in pixels (they differ on Retina).
struct Display: Equatable {
  let id: CGDirectDisplayID
  let bounds: CGRect
  /// Size of the video to send.
  let width: Int
  let height: Int

  static func main() -> Display? {
    let id = CGMainDisplayID()
    let bounds = CGDisplayBounds(id)
    guard let mode = CGDisplayCopyDisplayMode(id), mode.width > 0 else { return nil }
    let scale = Double(mode.pixelWidth) / Double(mode.width)
    let (width, height) = fit(
      width: Int(bounds.width * scale), height: Int(bounds.height * scale), maxWidth: 1920, maxHeight: 1080)
    guard width > 0, height > 0 else { return nil }
    return Display(id: id, bounds: bounds, width: width, height: height)
  }
}

/// Captures the screen, encodes it as H.264 and hands it over. All state is touched only on queue.
final class Capture: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  private static let framesPerSecond: Int32 = 60
  private static let bitsPerSecond = 15_000_000
  /// Limit on frames being encoded or not yet taken by the socket.
  private static let pendingLimit = 4
  /// Enough that capture does not stall while the latest picture and the ones being encoded are held.
  private static let capturePool = 8

  private let display: Display
  private let queue: DispatchQueue
  private let send: (_ packets: Data, _ done: @escaping () -> Void) -> Void
  private let fail: (String) -> Void

  private var stream: SCStream?
  private var encoder: VTCompressionSession?
  private var gate = FrameGate(limit: pendingLimit)
  private var picture: CVImageBuffer?
  /// When the latest picture was captured. Cleared once it has been encoded.
  private var pictureAt: Double?

  /// fail may be called more than once.
  init(
    display: Display, queue: DispatchQueue, send: @escaping (Data, @escaping () -> Void) -> Void,
    fail: @escaping (String) -> Void
  ) {
    self.display = display
    self.queue = queue
    self.send = send
    self.fail = fail
  }

  func start() {
    guard let encoder = makeEncoder() else { return }
    self.encoder = encoder
    Task {
      do {
        let stream = try await openStream()
        queue.async { self.stream = stream }
      } catch {
        queue.async { self.fail("could not start screen capture (\((error as NSError).code))") }
      }
    }
  }

  func keyframe() {
    gate.keyframe()
    pump()
  }

  func hold(_ on: Bool) {
    gate.hold(on)
    pump()
  }

  // ── Capture ──

  private func openStream() async throws -> SCStream {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let screen = content.displays.first(where: { $0.displayID == display.id }) else {
      throw SCStreamError(.noDisplayList)
    }
    let config = SCStreamConfiguration()
    config.width = display.width
    config.height = display.height
    config.minimumFrameInterval = CMTime(value: 1, timescale: Self.framesPerSecond)
    config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    config.showsCursor = true
    config.queueDepth = Self.capturePool
    let filter = SCContentFilter(display: screen, excludingWindows: [])
    let stream = SCStream(filter: filter, configuration: config, delegate: self)
    try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    try await stream.startCapture()
    return stream
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    queue.async { self.fail("screen capture stopped (\((error as NSError).code))") }
  }

  /// No complete frame arrives while the screen is still, so keep the latest picture.
  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
    guard let image = sample.imageBuffer,
      let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
        as? [[SCStreamFrameInfo: Any]])?.first,
      info[.status] as? Int == SCFrameStatus.complete.rawValue
    else { return }
    let age = CMClockGetTime(CMClockGetHostTimeClock()) - sample.presentationTimeStamp
    picture = image
    pictureAt = now() - age.seconds * 1000
    gate.captured()
    pump()
  }

  // ── Encoding ──

  private func makeEncoder() -> VTCompressionSession? {
    var session: VTCompressionSession?
    let status = VTCompressionSessionCreate(
      allocator: nil, width: Int32(display.width), height: Int32(display.height), codecType: kCMVideoCodecType_H264,
      encoderSpecification: [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary,
      imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil,
      compressionSessionOut: &session)
    guard status == noErr, let session else {
      fail("could not create the video encoder (\(status))")
      return nil
    }
    let settings: [(CFString, CFTypeRef)] = [
      (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue),
      (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse),
      (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel),
      (kVTCompressionPropertyKey_AverageBitRate, Self.bitsPerSecond as CFNumber),
      (kVTCompressionPropertyKey_ExpectedFrameRate, Self.framesPerSecond as CFNumber),
      // A keyframe is large and blocks a slow network for a long time. No frames are lost, so send one only when the
      // daemon asks.
      (kVTCompressionPropertyKey_MaxKeyFrameInterval, Int32.max as CFNumber),
    ]
    for (key, value) in settings {
      let status = VTSessionSetProperty(session, key: key, value: value)
      if status != noErr { log("could not change an encoder setting: \(key) \(status)") }
    }
    return session
  }

  private func pump() {
    guard let encoder, let picture, let key = gate.next() else { return }
    let ptsMs = pictureAt ?? now()
    pictureAt = nil
    // Use the current time instead of the capture time, so time still advances when the same picture is encoded again.
    let status = VTCompressionSessionEncodeFrame(
      encoder, imageBuffer: picture, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
      duration: .invalid, frameProperties: key ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil,
      infoFlagsOut: nil
    ) { [weak self] status, _, sample in
      self?.queue.async { self?.encoded(status, sample, ptsMs: ptsMs, askedKey: key) }
    }
    if status != noErr { fail("video encoding failed (\(status))") }
  }

  private func encoded(_ status: OSStatus, _ sample: CMSampleBuffer?, ptsMs: Double, askedKey: Bool) {
    guard status == noErr else { return fail("video encoding failed (\(status))") }
    guard let sample else {
      gate.skipped(key: askedKey)
      return pumpLater()
    }
    let key = isKey(sample)
    let packets = packets(sample, key: key, ptsMs: ptsMs)
    guard gate.encoded(key: key, usable: packets != nil, asked: askedKey), let packets else { return pumpLater() }
    send(packets) { [weak self] in
      self?.gate.sent()
      if askedKey && !key { self?.pumpLater() } else { self?.pump() }
    }
  }

  /// Waits one frame so that repeated drops by the encoder do not cause a busy loop.
  private func pumpLater() {
    queue.asyncAfter(deadline: .now() + 1 / Double(Self.framesPerSecond)) { [weak self] in self?.pump() }
  }

  /// Splits a keyframe into config (kind 2) and frame (kind 3). nil if the frame cannot be sent.
  private func packets(_ sample: CMSampleBuffer, key: Bool, ptsMs: Double) -> Data? {
    guard let avcc = try? sample.dataBuffer?.dataBytes(), let picture = annexB(avcc: avcc) else { return nil }
    func packet(_ kind: UInt8, _ data: Data) -> Data? {
      let frame = Wire.deviceFrame(
        kind: kind, width: display.width, height: display.height, ptsMs: ptsMs, data: data)
      return frame.count < Wire.maxBytes ? Wire.encode(kind: 2, body: frame) : nil
    }
    guard key else { return packet(4, picture) }
    guard let format = sample.formatDescription, let config = parameterSets(format), let head = packet(2, config),
      let body = packet(3, picture)
    else { return nil }
    return head + body
  }
}

private func isKey(_ sample: CMSampleBuffer) -> Bool {
  let info = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
  return !(info?.first?[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
}

/// Joins the SPS and PPS in the start code format.
private func parameterSets(_ format: CMFormatDescription) -> Data? {
  var out = Data()
  for index in 0..<2 {
    var bytes: UnsafePointer<UInt8>?
    var count = 0
    let status = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
      format, parameterSetIndex: index, parameterSetPointerOut: &bytes, parameterSetSizeOut: &count,
      parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil)
    guard status == noErr, let bytes else { return nil }
    out += startCode
    out.append(bytes, count: count)
  }
  return out
}

private func now() -> Double { Date().timeIntervalSince1970 * 1000 }

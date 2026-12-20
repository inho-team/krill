import AppKit
import KrillScreenCore
@preconcurrency import ScreenCaptureKit
import VideoToolbox

/// 주 모니터. 좌표는 점, 캡처 크기는 픽셀로 잰다(Retina에서는 둘이 다르다).
struct Display: Equatable {
  let id: CGDirectDisplayID
  let bounds: CGRect
  /// 보낼 영상의 크기.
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

/// 화면을 캡처하고 H.264로 압축해 넘긴다. 모든 상태는 queue에서만 만진다.
final class Capture: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  private static let framesPerSecond: Int32 = 60
  private static let bitsPerSecond = 15_000_000
  /// 압축 중이거나 소켓이 아직 받아 가지 않은 프레임의 한도.
  private static let pendingLimit = 4
  /// 마지막 화면 하나와 압축 중인 화면을 붙들어도 캡처가 멈추지 않을 만큼.
  private static let capturePool = 8

  private let display: Display
  private let queue: DispatchQueue
  private let send: (_ packets: Data, _ done: @escaping () -> Void) -> Void
  private let fail: (String) -> Void

  private var stream: SCStream?
  private var encoder: VTCompressionSession?
  private var gate = FrameGate(limit: pendingLimit)
  private var picture: CVImageBuffer?
  /// 마지막 화면을 캡처한 시각. 한 번 압축하면 비운다.
  private var pictureAt: Double?

  /// fail은 여러 번 부를 수 있다.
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
        queue.async { self.fail("화면 캡처를 시작하지 못했다(\((error as NSError).code))") }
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

  // ── 캡처 ──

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
    queue.async { self.fail("화면 캡처가 중단됐다(\((error as NSError).code))") }
  }

  /// 화면이 멈춰 있으면 complete가 오지 않는다. 그래서 마지막 화면을 들고 있는다.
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

  // ── 압축 ──

  private func makeEncoder() -> VTCompressionSession? {
    var session: VTCompressionSession?
    let status = VTCompressionSessionCreate(
      allocator: nil, width: Int32(display.width), height: Int32(display.height), codecType: kCMVideoCodecType_H264,
      encoderSpecification: [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary,
      imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil,
      compressionSessionOut: &session)
    guard status == noErr, let session else {
      fail("영상 압축기를 만들지 못했다(\(status))")
      return nil
    }
    let settings: [(CFString, CFTypeRef)] = [
      (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue),
      (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse),
      (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel),
      (kVTCompressionPropertyKey_AverageBitRate, Self.bitsPerSecond as CFNumber),
      (kVTCompressionPropertyKey_ExpectedFrameRate, Self.framesPerSecond as CFNumber),
      // 한 장이 커서 느린 망을 오래 막는다. 잃는 프레임이 없으니 데몬이 청할 때만 보낸다.
      (kVTCompressionPropertyKey_MaxKeyFrameInterval, Int32.max as CFNumber),
    ]
    for (key, value) in settings {
      let status = VTSessionSetProperty(session, key: key, value: value)
      if status != noErr { log("압축 설정을 바꾸지 못했다: \(key) \(status)") }
    }
    return session
  }

  private func pump() {
    guard let encoder, let picture, let key = gate.next() else { return }
    let ptsMs = pictureAt ?? now()
    pictureAt = nil
    // 같은 화면을 다시 압축할 때도 시각이 늘어나도록 캡처 시각 대신 지금 시각을 쓴다.
    let status = VTCompressionSessionEncodeFrame(
      encoder, imageBuffer: picture, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
      duration: .invalid, frameProperties: key ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil,
      infoFlagsOut: nil
    ) { [weak self] status, _, sample in
      self?.queue.async { self?.encoded(status, sample, ptsMs: ptsMs, askedKey: key) }
    }
    if status != noErr { fail("영상 압축에 실패했다(\(status))") }
  }

  private func encoded(_ status: OSStatus, _ sample: CMSampleBuffer?, ptsMs: Double, askedKey: Bool) {
    guard status == noErr else { return fail("영상 압축에 실패했다(\(status))") }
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

  /// 압축기가 거듭 버릴 때 쉬지 않고 돌지 않게 한 프레임 쉰다.
  private func pumpLater() {
    queue.asyncAfter(deadline: .now() + 1 / Double(Self.framesPerSecond)) { [weak self] in self?.pump() }
  }

  /// 키프레임은 설정(kind 2)과 프레임(kind 3)으로 나눈다. 보낼 수 없는 프레임이면 nil.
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

/// SPS와 PPS를 시작 코드 형식으로 잇는다.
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

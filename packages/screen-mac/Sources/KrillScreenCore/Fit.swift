import CoreGraphics

/// The size that fits within the limit, keeping the aspect ratio. Never enlarges, and rounds down to even numbers so
/// the encoder accepts it.
public func fit(width: Int, height: Int, maxWidth: Int, maxHeight: Int) -> (Int, Int) {
  guard width > 0, height > 0 else { return (0, 0) }
  var size = (width, height)
  if width > maxWidth || height > maxHeight {
    let wide = width * maxHeight > height * maxWidth
    size = wide ? (maxWidth, height * maxWidth / width) : (width * maxHeight / height, maxHeight)
  }
  return (size.0 & ~1, size.1 & ~1)
}

/// Converts ratio coordinates (0..1) to a point inside the display. 1 is the last pixel, so it never crosses to the
/// next display.
public func point(x: Double, y: Double, in bounds: CGRect) -> CGPoint {
  func place(_ ratio: Double, _ start: CGFloat, _ length: CGFloat) -> CGFloat {
    start + min(max(ratio, 0), 1) * (length - 1)
  }
  return CGPoint(x: place(x, bounds.minX, bounds.width), y: place(y, bounds.minY, bounds.height))
}

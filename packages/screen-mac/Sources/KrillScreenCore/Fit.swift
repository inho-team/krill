import CoreGraphics

/// 비율을 지켜 한도 안에 맞춘 크기. 키우지 않고, 압축기가 받도록 짝수로 내린다.
public func fit(width: Int, height: Int, maxWidth: Int, maxHeight: Int) -> (Int, Int) {
  guard width > 0, height > 0 else { return (0, 0) }
  var size = (width, height)
  if width > maxWidth || height > maxHeight {
    let wide = width * maxHeight > height * maxWidth
    size = wide ? (maxWidth, height * maxWidth / width) : (width * maxHeight / height, maxHeight)
  }
  return (size.0 & ~1, size.1 & ~1)
}

/// 비율 좌표(0..1)를 모니터 안의 점으로 바꾼다. 1은 마지막 픽셀이라 옆 모니터로 넘어가지 않는다.
public func point(x: Double, y: Double, in bounds: CGRect) -> CGPoint {
  func place(_ ratio: Double, _ start: CGFloat, _ length: CGFloat) -> CGFloat {
    start + min(max(ratio, 0), 1) * (length - 1)
  }
  return CGPoint(x: place(x, bounds.minX, bounds.width), y: place(y, bounds.minY, bounds.height))
}

// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "krill-screen",
  platforms: [.macOS(.v15)],
  targets: [
    // 화면과 입력에 손대지 않는 순수 로직. 시험은 여기만 한다.
    .target(name: "KrillScreenCore"),
    .executableTarget(name: "krill-screen", dependencies: ["KrillScreenCore"]),
    .testTarget(name: "KrillScreenCoreTests", dependencies: ["KrillScreenCore"]),
  ],
  swiftLanguageModes: [.v5]
)

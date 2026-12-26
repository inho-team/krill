// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "krill-screen",
  platforms: [.macOS(.v15)],
  targets: [
    // Pure logic that never touches the screen or input. Only this target has tests.
    .target(name: "KrillScreenCore"),
    .executableTarget(name: "krill-screen", dependencies: ["KrillScreenCore"]),
    .testTarget(name: "KrillScreenCoreTests", dependencies: ["KrillScreenCore"]),
  ],
  swiftLanguageModes: [.v5]
)

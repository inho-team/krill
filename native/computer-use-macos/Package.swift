// swift-tools-version: 6.0
// Ported from orca 4eaacae native/computer-use-macos/Package.swift, MIT.

import PackageDescription

let package = Package(
    name: "KrillComputerUseMacOS",
    platforms: [
        // Keep equal to LSMinimumSystemVersion in Info.plist.in.
        .macOS("13.4")
    ],
    products: [
        .library(
            name: "KrillComputerUseMacOSCore",
            targets: ["KrillComputerUseMacOSCore"]
        ),
        .executable(
            name: "krill-computer-use-macos",
            targets: ["KrillComputerUseMacOS"]
        )
    ],
    targets: [
        .target(
            name: "KrillComputerUseMacOSCore",
            path: "Sources/KrillComputerUseMacOSCore"
        ),
        .executableTarget(
            name: "KrillComputerUseMacOS",
            dependencies: ["KrillComputerUseMacOSCore"],
            path: "Sources/KrillComputerUseMacOS"
        ),
        .testTarget(
            name: "KrillComputerUseMacOSTests",
            dependencies: ["KrillComputerUseMacOSCore"],
            path: "Tests/KrillComputerUseMacOSTests"
        )
    ]
)

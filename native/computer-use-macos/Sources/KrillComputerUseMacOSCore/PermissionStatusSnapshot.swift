// Ported from orca 4eaacae native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/PermissionStatusSnapshot.swift, MIT.
import Dispatch
import Foundation

public struct PermissionStatusSnapshot: Equatable, Sendable {
    public let accessibilityGranted: Bool
    public let screenshotsGranted: Bool

    public init(accessibilityGranted: Bool, screenshotsGranted: Bool) {
        self.accessibilityGranted = accessibilityGranted
        self.screenshotsGranted = screenshotsGranted
    }
}

public enum PermissionStatusSnapshotProbe {
    public typealias Probe = @Sendable () -> Bool

    private static let probeQueue = DispatchQueue(
        label: "dev.krill.computer-use-permission-status",
        attributes: .concurrent
    )

    public static func capture(
        accessibilityProbe: @escaping Probe,
        screenshotsProbe: @escaping Probe
    ) -> PermissionStatusSnapshot {
        let result = PermissionStatusSnapshotResult()
        let group = DispatchGroup()

        group.enter()
        probeQueue.async {
            result.recordAccessibility(accessibilityProbe())
            group.leave()
        }
        group.enter()
        probeQueue.async {
            result.recordScreenshots(screenshotsProbe())
            group.leave()
        }
        group.wait()
        return result.snapshot
    }
}

private final class PermissionStatusSnapshotResult: @unchecked Sendable {
    private let lock = NSLock()
    private var accessibilityGranted = false
    private var screenshotsGranted = false

    var snapshot: PermissionStatusSnapshot {
        lock.lock()
        defer { lock.unlock() }
        return PermissionStatusSnapshot(
            accessibilityGranted: accessibilityGranted,
            screenshotsGranted: screenshotsGranted
        )
    }

    func recordAccessibility(_ granted: Bool) {
        lock.lock()
        accessibilityGranted = granted
        lock.unlock()
    }

    func recordScreenshots(_ granted: Bool) {
        lock.lock()
        screenshotsGranted = granted
        lock.unlock()
    }
}

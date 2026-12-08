import Darwin
import Dispatch

/// Reads bounded UTF-8 request lines from one authenticated connection.
public final class AgentRequestReader {
    private let fd: Int32
    private let maxLineBytes: Int
    private let idleTimeout: DispatchTimeInterval
    private let frameTimeout: DispatchTimeInterval
    private var pending: [UInt8] = []

    public init(
        fileDescriptor: Int32,
        maxLineBytes: Int = 1 << 20,
        idleTimeout: DispatchTimeInterval = .seconds(125),
        frameTimeout: DispatchTimeInterval = .seconds(8)
    ) {
        fd = fileDescriptor
        self.maxLineBytes = maxLineBytes
        self.idleTimeout = idleTimeout
        self.frameTimeout = frameTimeout
    }

    /// Returns nil on EOF, malformed framing, or timeout.
    public func readLine() -> String? {
        var deadline = DispatchTime.now() + (pending.isEmpty ? idleTimeout : frameTimeout)
        var buffer = [UInt8](repeating: 0, count: 4096)
        var scanned = 0
        while true {
            if let newline = pending[scanned...].firstIndex(of: 10) {
                guard newline <= maxLineBytes else { return nil }
                let line = String(bytes: pending[..<newline], encoding: .utf8)
                pending.removeFirst(newline + 1)
                return line
            }
            guard pending.count <= maxLineBytes, wait(until: deadline) else { return nil }
            scanned = pending.count
            let count = buffer.withUnsafeMutableBytes { read(fd, $0.baseAddress, $0.count) }
            if count < 0 && errno == EINTR { continue }
            guard count > 0 else { return nil }
            if pending.isEmpty { deadline = DispatchTime.now() + frameTimeout }
            pending.append(contentsOf: buffer.prefix(count))
        }
    }

    private func wait(until deadline: DispatchTime) -> Bool {
        var descriptor = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
        while true {
            let now = DispatchTime.now().uptimeNanoseconds
            let end = deadline.uptimeNanoseconds
            guard end > now else { return false }
            let milliseconds = Int32(clamping: (end - now - 1) / 1_000_000 + 1)
            let ready = poll(&descriptor, 1, milliseconds)
            if ready < 0 && errno == EINTR { continue }
            return ready > 0
        }
    }
}

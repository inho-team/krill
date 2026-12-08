import Darwin
import Dispatch
import KrillComputerUseMacOSCore
import XCTest

final class AgentRequestReaderTests: XCTestCase {
    func testReadsMultipleRequestsFromOneWrite() throws {
        try withSockets { reader, writer in
            let requests = AgentRequestReader(fileDescriptor: reader, maxLineBytes: 5)
            try send("first\nnext\n", to: writer)
            XCTAssertEqual(requests.readLine(), "first")
            XCTAssertEqual(requests.readLine(), "next")
        }
    }

    func testRejectsOversizedLineBeforeNewline() throws {
        try withSockets { reader, writer in
            let requests = AgentRequestReader(fileDescriptor: reader, maxLineBytes: 5, idleTimeout: .seconds(1))
            try send("too long", to: writer)
            XCTAssertNil(requests.readLine())
        }
    }

    func testPartialLineTimesOutWithPeerStillConnected() throws {
        try withSockets { reader, writer in
            let requests = AgentRequestReader(fileDescriptor: reader, frameTimeout: .milliseconds(20))
            try send("partial", to: writer)
            let start = DispatchTime.now()
            XCTAssertNil(requests.readLine())
            XCTAssertLessThan(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds, 1_000_000_000)
        }
    }

    private func withSockets(_ operation: (Int32, Int32) throws -> Void) throws {
        var sockets = [Int32](repeating: -1, count: 2)
        guard socketpair(AF_UNIX, SOCK_STREAM, 0, &sockets) == 0 else {
            throw POSIXError(.EIO)
        }
        defer { for socket in sockets { close(socket) } }
        try operation(sockets[0], sockets[1])
    }

    private func send(_ text: String, to socket: Int32) throws {
        let bytes = Array(text.utf8)
        let written = bytes.withUnsafeBytes { write(socket, $0.baseAddress, $0.count) }
        guard written == bytes.count else { throw POSIXError(.EIO) }
    }
}

// Ported from orca 4eaacae native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/AgentConnectionRequestLoop.swift, MIT.
import Foundation

public enum AgentConnectionRequestLoop {
    /// Serves an authorized peer until `readLine` returns nil or `handle` returns false.
    public static func run(authorized: Bool, readLine: () -> String?, handle: (String) -> Bool) {
        guard authorized else { return }
        var keepServing = true
        while keepServing {
            // Why: a connection thread outlives its requests; without a per-request pool, objects
            // autoreleased while encoding a screenshot keep its WindowServer buffer until disconnect.
            keepServing = autoreleasepool {
                guard let line = readLine() else { return false }
                return handle(line)
            }
        }
    }
}

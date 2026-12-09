import Foundation
import Security
import Testing
@testable import KrillComputerUseMacOSCore

@Test func certificateHelperRequiresItsLeaf() {
    let leaf = Data([0x01])
    #expect(AgentPeerValidation(signatureFlags: 0, certificateLeaf: leaf) == .certificate(leaf: leaf))
}

@Test func adHocHelperRequiresTheFlagAndAnEmptyChain() {
    let adHoc = SecCodeSignatureFlags.adhoc.rawValue
    #expect(AgentPeerValidation(signatureFlags: adHoc, certificateLeaf: nil) == .adHoc)
    #expect(AgentPeerValidation(signatureFlags: adHoc, certificateLeaf: Data([0x01])) == nil)
}

@Test func unavailableSignatureEvidenceDoesNotDowngradeAuthentication() {
    #expect(AgentPeerValidation(signatureFlags: nil, certificateLeaf: nil) == nil)
    #expect(AgentPeerValidation(signatureFlags: 0, certificateLeaf: nil) == nil)
}

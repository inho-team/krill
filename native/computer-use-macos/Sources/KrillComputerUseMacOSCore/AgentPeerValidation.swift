import Darwin
import Foundation
import Security

/// The authentication policy selected from the helper's validated code signature.
public enum AgentPeerValidation: Equatable, Sendable {
    case certificate(leaf: Data)
    case adHoc

    public var modeDescription: String {
        switch self {
        case .certificate:
            return "certificate (daemon identifier, matching leaf certificate, and session token)"
        case .adHoc:
            return "ad-hoc (matching effective UID and session token)"
        }
    }

    /// An absent leaf alone cannot establish that the helper was signed ad-hoc.
    init?(signatureFlags: UInt32?, certificateLeaf: Data?) {
        guard let signatureFlags else { return nil }
        let isAdHoc = SecCodeSignatureFlags(rawValue: signatureFlags).contains(.adhoc)
        switch (isAdHoc, certificateLeaf) {
        case (true, nil):
            self = .adHoc
        case (false, .some(let leaf)):
            self = .certificate(leaf: leaf)
        default:
            return nil
        }
    }

    /// Selects a policy only after Security.framework validates the helper's signature.
    public static func forCurrentProcess() -> Self? {
        var code: SecCode?
        guard SecCodeCopySelf([], &code) == errSecSuccess,
              let code,
              let info = signingInformation(code)
        else { return nil }

        let certificates = info[kSecCodeInfoCertificates as String]
        guard certificates == nil || certificates is [SecCertificate] else { return nil }
        return Self(
            signatureFlags: info[kSecCodeInfoFlags as String] as? UInt32,
            certificateLeaf: signingLeaf(in: info)
        )
    }

    /// Checks the kernel-identified peer before its request stream is read.
    public func authorizesPeer(_ fd: Int32) -> Bool {
        switch self {
        case .certificate(let leaf):
            return Self.hasMatchingSignature(fd, leaf: leaf)
        case .adHoc:
            var uid: uid_t = 0
            var gid: gid_t = 0
            return getpeereid(fd, &uid, &gid) == 0 && uid == geteuid()
        }
    }

    private static func hasMatchingSignature(_ fd: Int32, leaf: Data) -> Bool {
        guard var auditToken = peerAuditToken(fd) else { return false }
        // The kernel's peer audit token identifies the live process without a PID lookup race.
        let tokenData = withUnsafeBytes(of: &auditToken) { Data($0) }
        let attributes = [kSecGuestAttributeAudit as String: tokenData] as CFDictionary
        var guestCode: SecCode?
        guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &guestCode) == errSecSuccess,
              let guestCode,
              SecCodeCheckValidity(guestCode, [], nil) == errSecSuccess,
              let info = signingInformation(guestCode),
              info[kSecCodeInfoIdentifier as String] as? String == "dev.krill.krill-daemon"
        else { return false }
        return signingLeaf(in: info) == leaf
    }

    private static func peerAuditToken(_ fd: Int32) -> audit_token_t? {
        var token = audit_token_t()
        var length = socklen_t(MemoryLayout<audit_token_t>.size)
        let result = withUnsafeMutablePointer(to: &token) { pointer in
            getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, pointer, &length)
        }
        return result == 0 && length == socklen_t(MemoryLayout<audit_token_t>.size) ? token : nil
    }

    private static func signingInformation(_ code: SecCode) -> [String: Any]? {
        var staticCode: SecStaticCode?
        guard SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess,
              let staticCode,
              SecStaticCodeCheckValidity(staticCode, [], nil) == errSecSuccess
        else { return nil }

        var info: CFDictionary?
        guard SecCodeCopySigningInformation(
            staticCode,
            SecCSFlags(rawValue: kSecCSSigningInformation),
            &info
        ) == errSecSuccess else { return nil }
        return info as? [String: Any]
    }

    private static func signingLeaf(in info: [String: Any]) -> Data? {
        guard let chain = info[kSecCodeInfoCertificates as String] as? [SecCertificate],
              let leaf = chain.first
        else { return nil }
        return SecCertificateCopyData(leaf) as Data
    }
}

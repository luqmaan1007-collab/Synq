import Foundation
import CryptoKit

/// X25519 + HKDF-SHA256 + AES-256-GCM primitives matching Synq WebCrypto SGN/1.
public final class SynqSGN {
    private let agreement: Curve25519.KeyAgreement.PrivateKey
    public var agreementPublicKey: String { Self.base64url(agreement.publicKey.rawRepresentation) }

    public init() { agreement = Curve25519.KeyAgreement.PrivateKey() }

    public func deriveSessionKey(remotePublicKey: String, context: String = "synq-sgn-v1") throws -> Data {
        let raw = try Self.decodeBase64url(remotePublicKey)
        guard raw.count == 32 else { throw SGNError.invalidKey }
        let remote = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: raw)
        let shared = try agreement.sharedSecretFromKeyAgreement(with: remote)
        let key = shared.hkdfDerivedSymmetricKey(using: SHA256.self,
            salt: Data(context.utf8), sharedInfo: Data("Synq SGN session".utf8), outputByteCount: 32)
        return key.withUnsafeBytes { Data($0) }
    }

    public static func sealFrame(key: Data, callID: String, plaintext: Data) throws -> Data {
        guard key.count == 32 else { throw SGNError.invalidKey }
        let nonce = AES.GCM.Nonce(); let aad = try uuidBytes(callID)
        let box = try AES.GCM.seal(plaintext, using: SymmetricKey(data: key), nonce: nonce, authenticating: aad)
        return Data(nonce) + box.ciphertext + box.tag
    }

    public static func openFrame(key: Data, callID: String, frame: Data) throws -> Data {
        guard key.count == 32, frame.count >= 28 else { throw SGNError.invalidFrame }
        let nonce = try AES.GCM.Nonce(data: frame.prefix(12))
        let ciphertext = frame.dropFirst(12).dropLast(16), tag = frame.suffix(16)
        let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
        return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: uuidBytes(callID))
    }

    private static func uuidBytes(_ value: String) throws -> Data {
        let hex = value.replacingOccurrences(of: "-", with: "")
        guard hex.range(of: "^[0-9a-fA-F]{32}$", options: .regularExpression) != nil else { throw SGNError.invalidFrame }
        var out = Data(); var i = hex.startIndex
        while i < hex.endIndex { let j = hex.index(i, offsetBy: 2); guard let b = UInt8(hex[i..<j], radix: 16) else { throw SGNError.invalidFrame }; out.append(b); i = j }
        return out
    }
    private static func base64url(_ data: Data) -> String { data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
    private static func decodeBase64url(_ text: String) throws -> Data {
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s.append("=") }
        guard let d = Data(base64Encoded: s) else { throw SGNError.invalidKey }; return d
    }
    private enum SGNError: Error { case invalidKey, invalidFrame }
}

/// Couples 48 kHz SNC capture/playback to Opus. CallSession owns SGN encryption and fragmentation.
public final class SynqEncryptedSNC {
    private let engine: SynqSNC
    private let codec: SynqOpusCodec
    private let holder: SynqOpusHolder
    public init(onOpusPacket: @escaping (Data, UInt64) -> Void, onError: @escaping (Error) -> Void = { _ in }) throws {
        let holder = SynqOpusHolder()
        let engine = SynqSNC { pcm in do { try holder.codec?.encodePCM16(pcm, timestampUs: UInt64(DispatchTime.now().uptimeNanoseconds / 1000)) } catch { onError(error) } }
        self.engine = engine
        let codec = try SynqOpusCodec(); self.codec = codec; holder.codec = codec
        self.holder = holder
        codec.onEncoded = onOpusPacket
        codec.onDecoded = { [weak engine] pcm, _ in
            guard let samples = pcm.int16ChannelData else { return }
            let data = Data(bytes: samples[0], count: Int(pcm.frameLength) * MemoryLayout<Int16>.size)
            try? engine?.playPCM16(data)
        }
    }
    public func start() throws { try engine.start() }
    public func receiveOpus(_ packet: Data, timestampUs: UInt64) throws { try codec.decode(packet, timestampUs: timestampUs) }
    public func setBitrate(_ bitsPerSecond: Int) { codec.setBitrate(bitsPerSecond) }
    public func stop() { engine.stop(); codec.close(); holder.codec = nil }
}
private final class SynqOpusHolder { var codec: SynqOpusCodec? }

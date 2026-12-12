import Foundation
import CryptoKit

/// Signed ephemeral SGN/2 key exchange with Ed25519 identity binding and X25519 forward secrecy.
public final class SynqSGN2 {
    public struct Hello: Codable {
        public let role: String; public let callID: String; public let deviceID: String
        public let nonce: String; public let signingKey: String; public let agreementKey: String; public let signature: String
    }
    public struct State {
        public let hello: Hello; fileprivate let ephemeral: Curve25519.KeyAgreement.PrivateKey; fileprivate let expectedPeerID: String
    }
    public struct Session {
        public let key: Data; public let confirmationKey: Data; public let transcriptHash: Data
        public let role: String; public let peerDeviceID: String; public let callID: String
    }
    private let signing = Curve25519.Signing.PrivateKey()
    public let deviceID: String
    public var signingPublicKey: String { Self.b64(signing.publicKey.rawRepresentation) }

    public init() {
        let digest=SHA256.hash(data:signing.publicKey.rawRepresentation)
        deviceID="synq:"+String(Self.b64(Data(digest)).prefix(32))
    }

    public func begin(role:String,callID:String,expectedPeerID:String)throws->State {
        guard role=="initiator" || role=="responder", UUID(uuidString:callID) != nil,
              !expectedPeerID.isEmpty,expectedPeerID != deviceID else { throw SGN2Error.invalidHello }
        let ephemeral=Curve25519.KeyAgreement.PrivateKey()
        let body=Hello(role:role,callID:callID.lowercased(),deviceID:deviceID,
            nonce:Self.b64(Data((0..<32).map{_ in UInt8.random(in:0...255)})),
            signingKey:signingPublicKey,agreementKey:Self.b64(ephemeral.publicKey.rawRepresentation),signature:"")
        let signature=try signing.signature(for:Self.canonical(body))
        let hello=Hello(role:body.role,callID:body.callID,deviceID:body.deviceID,nonce:body.nonce,
            signingKey:body.signingKey,agreementKey:body.agreementKey,signature:Self.b64(signature))
        return State(hello:hello,ephemeral:ephemeral,expectedPeerID:expectedPeerID)
    }

    public func accept(_ state:State,peer:Hello)throws->(session:Session,confirmation:String) {
        let local=state.hello
        guard peer.role != local.role,peer.callID==local.callID,peer.deviceID==state.expectedPeerID else { throw SGN2Error.invalidHello }
        let signingRaw=try Self.un64(peer.signingKey),agreementRaw=try Self.un64(peer.agreementKey),signature=try Self.un64(peer.signature)
        let signingKey=try Curve25519.Signing.PublicKey(rawRepresentation:signingRaw)
        let identity="synq:"+String(Self.b64(Data(SHA256.hash(data:signingRaw))).prefix(32))
        guard identity==peer.deviceID, signingKey.isValidSignature(signature,for:Self.canonical(peer)) else { throw SGN2Error.invalidSignature }
        let remote=try Curve25519.KeyAgreement.PublicKey(rawRepresentation:agreementRaw)
        let shared=try state.ephemeral.sharedSecretFromKeyAgreement(with:remote)
        let initiator=local.role=="initiator" ? local : peer
        let responder=local.role=="responder" ? local : peer
        let transcript=try Self.uuidBytes(local.callID)+Self.canonical(initiator)+Self.canonical(responder)
        let hash=Data(SHA256.hash(data:transcript))
        let material=shared.hkdfDerivedSymmetricKey(using:SHA256.self,salt:hash,
            sharedInfo:Data("Synq SGN/2 session keys".utf8),outputByteCount:64)
        let materialData=material.withUnsafeBytes{Data($0)}
        let session=Session(key:materialData.prefix(32),confirmationKey:materialData.suffix(32),transcriptHash:hash,
            role:local.role,peerDeviceID:peer.deviceID,callID:local.callID)
        return (session,Self.confirmation(session))
    }

    public static func verifyConfirmation(_ session:Session,peerRole:String,proof:String)throws->Bool {
        guard peerRole != session.role else { return false }
        let expected=Self.hmac(key:session.confirmationKey,data:Data("Synq SGN/2 key-confirm|\(peerRole)|".utf8)+session.transcriptHash)
        return expected == (try Self.un64(proof))
    }

    private static func confirmation(_ s:Session)->String {
        b64(hmac(key:s.confirmationKey,data:Data("Synq SGN/2 key-confirm|\(s.role)|".utf8)+s.transcriptHash))
    }
    private static func canonical(_ h:Hello)->Data {
        let a:[String]=["SGN/2",h.role,h.callID,h.deviceID,h.nonce,h.signingKey,h.agreementKey]
        return (try? JSONSerialization.data(withJSONObject:a,options:[.fragmentsAllowed])) ?? Data()
    }
    private static func uuidBytes(_ text:String)throws->Data {
        let hex=text.replacingOccurrences(of:"-",with:"")
        guard hex.count==32 else { throw SGN2Error.invalidHello }
        var out=Data();var i=hex.startIndex
        while i<hex.endIndex { let j=hex.index(i,offsetBy:2);guard let b=UInt8(hex[i..<j],radix:16) else{throw SGN2Error.invalidHello};out.append(b);i=j }
        return out
    }
    private static func hmac(key:Data,data:Data)->Data {
        Data(HMAC<SHA256>.authenticationCode(for:data,using:SymmetricKey(data:key)))
    }
    private static func b64(_ d:Data)->String { d.base64EncodedString().replacingOccurrences(of:"+",with:"-").replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"") }
    private static func un64(_ s:String)throws->Data {
        var x=s.replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/");while x.count%4 != 0{x.append("=")}
        guard let d=Data(base64Encoded:x) else{throw SGN2Error.invalidHello};return d
    }
    private enum SGN2Error:Error { case invalidHello,invalidSignature }
}

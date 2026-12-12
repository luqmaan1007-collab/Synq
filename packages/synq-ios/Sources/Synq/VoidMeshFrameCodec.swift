import Foundation

public enum VoidMeshFrameType: UInt8 {
    case hello = 1, message = 2, ack = 3, callOffer = 4, callAnswer = 5, hangup = 6, media = 7
    var label: String {
        switch self { case .hello:return "hello";case .message:return "message";case .ack:return "ack";case .callOffer:return "call-offer";case .callAnswer:return "call-answer";case .hangup:return "hangup";case .media:return "media" }
    }
}
public struct VoidMeshFrame {
    public let type: VoidMeshFrameType
    public let sequence: UInt32
    public let sender: String
    public let recipient: String
    public let payload: Data
}
public enum VoidMeshFrameCodec {
    public static let maxPayload = 2 * 1024 * 1024
    private static let magic: [UInt8] = [0x56,0x4d,0x53,0x48]
    public static func encode(_ frame: VoidMeshFrame) throws -> Data {
        let sender=Data(frame.sender.utf8), recipient=Data(frame.recipient.utf8)
        guard !sender.isEmpty, sender.count<=96, !recipient.isEmpty, recipient.count<=96, frame.payload.count<=maxPayload else { throw CodecError.invalidFrame }
        var out=Data(magic);out.append(1);out.append(frame.type.rawValue)
        appendBE(frame.sequence,to:&out);appendBE(UInt16(sender.count),to:&out);appendBE(UInt16(recipient.count),to:&out);appendBE(UInt32(frame.payload.count),to:&out)
        out.append(sender);out.append(recipient);out.append(frame.payload);return out
    }
    public static func decode(_ data: Data) throws -> VoidMeshFrame {
        let b=[UInt8](data)
        guard b.count>=20,Array(b[0..<4])==magic,b[4]==1,let type=VoidMeshFrameType(rawValue:b[5]) else { throw CodecError.invalidFrame }
        let sequence=read32(b,6),senderLength=Int(read16(b,10)),recipientLength=Int(read16(b,12)),payloadLength=Int(read32(b,14))
        guard senderLength>0,senderLength<=96,recipientLength>0,recipientLength<=96,payloadLength<=maxPayload,b.count==18+senderLength+recipientLength+payloadLength else { throw CodecError.invalidFrame }
        let senderData=data.subdata(in:18..<(18+senderLength)),recipientStart=18+senderLength
        guard let sender=String(data:senderData,encoding:.utf8),let recipient=String(data:data.subdata(in:recipientStart..<(recipientStart+recipientLength)),encoding:.utf8) else { throw CodecError.invalidFrame }
        let payload=data.subdata(in:(recipientStart+recipientLength)..<data.count)
        return VoidMeshFrame(type:type,sequence:sequence,sender:sender,recipient:recipient,payload:payload)
    }
    private static func appendBE<T:FixedWidthInteger>(_ value:T,to data:inout Data){var v=value.bigEndian;withUnsafeBytes(of:&v){data.append(contentsOf:$0)}}
    private static func read16(_ b:[UInt8],_ i:Int)->UInt16{(UInt16(b[i])<<8)|UInt16(b[i+1])}
    private static func read32(_ b:[UInt8],_ i:Int)->UInt32{(UInt32(b[i])<<24)|(UInt32(b[i+1])<<16)|(UInt32(b[i+2])<<8)|UInt32(b[i+3])}
    private enum CodecError:Error{case invalidFrame}
}

/** Concrete native call transport over the SOCM-backed VoidMesh adapter. */
public final class VoidMeshSOCMCallTransport: SynqCallTransport {
    public var onEncryptedFrame: ((String,String,Data)->Void)?
    public var onMediaFeedback: ((String,UInt32,String,Int)->Void)?
    public var onSignal: ((String,Data)->Void)?
    private let adapter: VoidMeshSOCMAdapter
    private let localPeerID: String
    private let remotePeerID: String
    private let callID: UUID
    private var key: Data
    private var sequence: UInt32 = 1
    private var receivedSequences = Set<UInt32>()
    private let lock=NSLock()
    public init(adapter:VoidMeshSOCMAdapter,localPeerID:String,remotePeerID:String,callID:UUID,sessionKey:Data)throws{guard sessionKey.count==32 else{throw TransportError.invalidFeedback};self.adapter=adapter;self.localPeerID=localPeerID;self.remotePeerID=remotePeerID;self.callID=callID;self.key=sessionKey}
    public func start() throws {
        adapter.onBytes = { [weak self] bytes in
            guard let self else{return}
            do {
                let frame=try VoidMeshFrameCodec.decode(bytes)
                guard frame.sender==self.remotePeerID,frame.recipient==self.localPeerID,self.rememberSequence(frame.sequence) else{return}
                switch frame.type {
                case .media:
                    if frame.payload.starts(with:Self.qosMagic) {
                        let json=frame.payload.dropFirst(4)
                        guard let clear=try SynqSGN.openFrame(key:self.key,callID:self.callID.uuidString,frame:Data(json)),
                              let value=try JSONSerialization.jsonObject(with:clear) as? [String:Any],
                              value["callId"] as? String==self.callID.uuidString,
                              let stream=value["stream"] as? String,
                              let first=(value["firstMissing"] as? NSNumber)?.uint32Value,
                              let action=value["action"] as? String else{return}
                        self.onMediaFeedback?(stream,first,action,(value["count"] as? NSNumber)?.intValue ?? 1)
                    } else { self.onEncryptedFrame?(frame.sender,self.callID.uuidString,frame.payload) }
                case .callOffer,.callAnswer,.hangup: self.onSignal?(frame.type.label,try SynqSGN.openFrame(key:self.key,callID:self.callID.uuidString,frame:frame.payload))
                default: break
                }
            } catch { self.adapter.onError?(error) }
        }
    }
    public func sendCallInvite(to:String,callID:UUID) async throws {
        guard to==remotePeerID,callID==self.callID else{throw TransportError.peerMismatch}
        let clear=try JSONSerialization.data(withJSONObject:["callId":callID.uuidString,"video":true])
        try send(type:.callOffer,payload:SynqSGN.sealFrame(key:key,callID:callID.uuidString,plaintext:clear))
    }
    public func sendCallAnswer(to:String,callID:UUID,accepted:Bool,videoEnabled:Bool)throws {
        guard to==remotePeerID,callID==self.callID else{throw TransportError.peerMismatch}
        let clear=try JSONSerialization.data(withJSONObject:["callId":callID.uuidString,"accepted":accepted,"video":videoEnabled])
        try send(type:.callAnswer,payload:SynqSGN.sealFrame(key:key,callID:callID.uuidString,plaintext:clear))
    }
    public func sendHangup(to:String,callID:UUID)throws {
        guard to==remotePeerID,callID==self.callID else{throw TransportError.peerMismatch}
        let clear=try JSONSerialization.data(withJSONObject:["callId":callID.uuidString])
        try send(type:.hangup,payload:SynqSGN.sealFrame(key:key,callID:callID.uuidString,plaintext:clear))
    }
    public func sendEncryptedFrame(to:String,callID:String,encryptedFrame:Data) {
        guard to==remotePeerID,callID.caseInsensitiveCompare(self.callID.uuidString) == .orderedSame else{return}
        try? send(type:.media,payload:encryptedFrame)
    }
    public func sendMediaFeedback(to:String,callID:UUID,stream:String,firstMissing:UInt32,count:Int,action:String) async throws {
        guard to==remotePeerID,callID==self.callID,["audio","video"].contains(stream),(1...64).contains(count),["nack","pli"].contains(action) else{throw TransportError.invalidFeedback}
        let clear=try JSONSerialization.data(withJSONObject:["callId":callID.uuidString,"stream":stream,"firstMissing":firstMissing,"count":count,"action":action])
        var payload=Data(Self.qosMagic);payload.append(try SynqSGN.sealFrame(key:key,callID:callID.uuidString,plaintext:clear))
        try send(type:.media,payload:payload)
    }
    public func stop(){adapter.close();onEncryptedFrame=nil;onMediaFeedback=nil;onSignal=nil;key.resetBytes(in:0..<key.count)}
    private func rememberSequence(_ value:UInt32)->Bool { lock.lock();defer{lock.unlock()};if receivedSequences.contains(value){return false};receivedSequences.insert(value);if receivedSequences.count>4096,let oldest=receivedSequences.first{receivedSequences.remove(oldest)};return true }
    private func send(type:VoidMeshFrameType,payload:Data)throws {
        lock.lock();let seq=sequence;sequence &+= 1;lock.unlock()
        let frame=VoidMeshFrame(type:type,sequence:seq,sender:localPeerID,recipient:remotePeerID,payload:payload)
        try adapter.send(VoidMeshFrameCodec.encode(frame))
    }
    private enum TransportError:Error{case peerMismatch,invalidFeedback}
    private static let qosMagic:[UInt8]=[0x51,0x4f,0x53,0x31]
}

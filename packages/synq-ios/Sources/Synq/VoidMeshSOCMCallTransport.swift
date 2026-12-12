import Foundation

/** Native SynqCallTransport using VMSH framing over the SOCM direct-peer adapter. */
public final class VoidMeshSOCMCallTransport: SynqCallTransport {
    public var onEncryptedFrame: ((String,String,Data)->Void)?
    public var onMediaFeedback: ((String,UInt32,String,Int)->Void)?
    public var onSignal: ((String,Data)->Void)?
    private let adapter: VoidMeshSOCMAdapter
    private let localPeerID: String
    private let remotePeerID: String
    private let callID: UUID
    private let lock=NSLock()
    private var sequence: UInt32=1

    public init(adapter:VoidMeshSOCMAdapter,localPeerID:String,remotePeerID:String,callID:UUID) {
        self.adapter=adapter;self.localPeerID=localPeerID;self.remotePeerID=remotePeerID;self.callID=callID
    }
    public func start() throws {
        adapter.onBytes = { [weak self] bytes in
            guard let self else{return}
            do {
                let frame=try VoidMeshFrameCodec.decode(bytes)
                guard frame.sender==self.remotePeerID,frame.recipient==self.localPeerID else{return}
                switch frame.type {
                case .media:
                    if frame.payload.starts(with:Self.qosMagic) {
                        let json=frame.payload.dropFirst(4)
                        guard let value=try JSONSerialization.jsonObject(with:Data(json)) as? [String:Any],
                              value["callId"] as? String == self.callID.uuidString,
                              let stream=value["stream"] as? String,
                              let first=(value["firstMissing"] as? NSNumber)?.uint32Value,
                              let action=value["action"] as? String else{return}
                        self.onMediaFeedback?(stream,first,action,(value["count"] as? NSNumber)?.intValue ?? 1)
                    } else { self.onEncryptedFrame?(frame.sender,self.callID.uuidString,frame.payload) }
                case .callOffer,.callAnswer,.hangup: self.onSignal?(frame.type.label,frame.payload)
                default: break
                }
            } catch { self.adapter.onError?(error) }
        }
    }
    public func sendCallInvite(to:String,callID:UUID) async throws {
        guard to==remotePeerID,callID==self.callID else{throw TransportError.peerMismatch}
        let payload=try JSONSerialization.data(withJSONObject:["callId":callID.uuidString,"video":true])
        try send(type:.callOffer,payload:payload)
    }
    public func sendCallAnswer(accepted:Bool,video:Bool=true)throws {
        try send(type:.callAnswer,payload:JSONSerialization.data(withJSONObject:["callId":callID.uuidString,"accepted":accepted,"video":video]))
    }
    public func sendHangup()throws {
        try send(type:.hangup,payload:JSONSerialization.data(withJSONObject:["callId":callID.uuidString]))
    }
    public func sendEncryptedFrame(to:String,callID:String,encryptedFrame:Data) {
        guard to==remotePeerID,callID.caseInsensitiveCompare(self.callID.uuidString) == .orderedSame else{return}
        try? send(type:.media,payload:encryptedFrame)
    }
    public func sendMediaFeedback(to:String,callID:UUID,stream:String,firstMissing:UInt32,count:Int,action:String) async throws {
        guard to==remotePeerID,callID==self.callID,["audio","video"].contains(stream),(1...64).contains(count),["nack","pli"].contains(action) else{throw TransportError.invalidFeedback}
        var payload=Data(Self.qosMagic)
        payload.append(try JSONSerialization.data(withJSONObject:["callId":callID.uuidString,"stream":stream,"firstMissing":firstMissing,"count":count,"action":action]))
        try send(type:.media,payload:payload)
    }
    public func stop(){adapter.close();onEncryptedFrame=nil;onMediaFeedback=nil;onSignal=nil}
    private func send(type:VoidMeshFrameType,payload:Data)throws {
        lock.lock();let current=sequence;sequence &+= 1;lock.unlock()
        let frame=VoidMeshFrame(type:type,sequence:current,sender:localPeerID,recipient:remotePeerID,payload:payload)
        try adapter.send(VoidMeshFrameCodec.encode(frame))
    }
    private enum TransportError:Error{case peerMismatch,invalidFeedback}
    private static let qosMagic:[UInt8]=[0x51,0x4f,0x53,0x31]
}

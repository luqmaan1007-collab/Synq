import Foundation

/// Native TextMesh session with SGN-authenticated text, delivery ACKs and bounded retry.
public final class TextMeshSOCMSession {
    public var onMessage: ((String,String)->Void)?
    public var onError: ((Error)->Void)?
    private let adapter: VoidMeshSOCMAdapter
    private let localPeerID: String
    private let remotePeerID: String
    private var key: Data
    private var sequence: UInt32 = 1
    private var pending: [String:Data] = [:]
    private var ackCache: [String:Data] = [:]
    private var processing = Set<String>()
    private let lock=NSLock()
    private static let maxPending=128
    private static let messageContext="00000000-0000-4000-8000-000000000001"

    public init(adapter:VoidMeshSOCMAdapter,localPeerID:String,remotePeerID:String,sessionKey:Data)throws {
        guard sessionKey.count==32 else{throw TextMeshError.invalidKey}
        self.adapter=adapter;self.localPeerID=localPeerID;self.remotePeerID=remotePeerID;self.key=sessionKey
        adapter.onBytes = { [weak self] bytes in do{try self?.receive(bytes)}catch{self?.onError?(error)} }
    }
    @discardableResult public func sendText(_ text:String)throws->String {
        guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{throw TextMeshError.emptyMessage}
        let id=UUID().uuidString
        let clear=try JSONSerialization.data(withJSONObject:["id":id,"text":text,"sentAt":Date().timeIntervalSince1970])
        let sealed=try SynqSGN.sealFrame(key:key,callID:Self.messageContext,plaintext:clear)
        let frame=try makeFrame(type:.message,payload:sealed)
        lock.lock();guard pending.count<Self.maxPending else{lock.unlock();throw TextMeshError.queueFull};pending[id]=frame;lock.unlock()
        try adapter.send(frame);return id
    }
    @discardableResult public func retryPending()throws->Int {
        lock.lock();let frames=Array(pending.values);lock.unlock()
        for frame in frames{try adapter.send(frame)}
        return frames.count
    }
    private func receive(_ bytes:Data)throws {
        let frame=try VoidMeshFrameCodec.decode(bytes)
        guard frame.sender==remotePeerID,frame.recipient==localPeerID else{return}
        switch frame.type {
        case .ack:
            let clear=try SynqSGN.openFrame(key:key,callID:Self.messageContext,frame:frame.payload)
            guard let value=try JSONSerialization.jsonObject(with:clear) as? [String:Any],let id=value["id"] as? String else{throw TextMeshError.invalidMessage}
            lock.lock();pending.removeValue(forKey:id);lock.unlock()
        case .message:
            let clear=try SynqSGN.openFrame(key:key,callID:Self.messageContext,frame:frame.payload)
            guard let value=try JSONSerialization.jsonObject(with:clear) as? [String:Any],let id=value["id"] as? String,let text=value["text"] as? String else{throw TextMeshError.invalidMessage}
            lock.lock()
            if let cached=ackCache[id] { lock.unlock(); try adapter.send(cached); return }
            if processing.contains(id) { lock.unlock(); return }
            processing.insert(id);lock.unlock()
            defer { lock.lock();processing.remove(id);lock.unlock() }
            onMessage?(text,id)
            let ack=try SynqSGN.sealFrame(key:key,callID:Self.messageContext,plaintext:JSONSerialization.data(withJSONObject:["id":id]))
            let ackFrame=try makeFrame(type:.ack,payload:ack)
            lock.lock();ackCache[id]=ackFrame;if ackCache.count>512,let first=ackCache.keys.first{ackCache.removeValue(forKey:first)};lock.unlock()
            try adapter.send(ackFrame)
        default: break
        }
    }
    private func makeFrame(type:VoidMeshFrameType,payload:Data)throws->Data {
        lock.lock();let current=sequence;sequence &+= 1;lock.unlock()
        return try VoidMeshFrameCodec.encode(VoidMeshFrame(type:type,sequence:current,sender:localPeerID,recipient:remotePeerID,payload:payload))
    }
    public func close(){adapter.close();lock.lock();pending.removeAll();ackCache.removeAll();processing.removeAll();key.resetBytes(in:0..<key.count);lock.unlock();onMessage=nil;onError=nil}
    deinit{close()}
    private enum TextMeshError:Error{case invalidKey,emptyMessage,queueFull,invalidMessage}
}

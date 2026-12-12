import Foundation

/// Pairwise encrypted offline text and small attachment transport.
/// Current single-frame payload cap is 60 KiB; chunked large-file transfer is not yet implemented.
public final class SOCMOfflineMessaging {
    public var onText: ((UUID, String) -> Void)?
    public var onImage: ((UUID, Data) -> Void)?
    public var onFile: ((UUID, Data) -> Void)?
    public var onVideoFrame: ((UUID, Data) -> Void)?
    public var onError: ((Error) -> Void)?
    private let transport: SOCMOfflineTransport
    private let peerID: String
    private var key: Data
    private var subscription: UUID?

    public init(transport: SOCMOfflineTransport, peerID: String, sessionKey: Data) throws {
        guard sessionKey.count == 32 else { throw OfflineMessageError.invalidKey }
        self.transport=transport; self.peerID=peerID; self.key=sessionKey
        self.subscription=transport.addFrameListener { [weak self] frame in
            guard let self, frame.from == peerID else { return }
            do {
                let clear=try SynqSGN.openFrame(key:self.key,callID:frame.callID.uuidString,frame:frame.payload)
                switch frame.type {
                case SOCMOfflineTransport.text:
                    guard let text=String(data:clear,encoding:.utf8) else { throw OfflineMessageError.invalidPayload }
                    self.onText?(frame.callID,text)
                case SOCMOfflineTransport.image: self.onImage?(frame.callID,clear)
                case SOCMOfflineTransport.file: self.onFile?(frame.callID,clear)
                case SOCMOfflineTransport.video: self.onVideoFrame?(frame.callID,clear)
                default: break
                }
            } catch { self.onError?(error) }
        }
    }

    private func send(_ type: UInt8, _ clear: Data, id: UUID = UUID()) throws {
        guard clear.count <= 60*1024-28 else { throw OfflineMessageError.payloadTooLarge }
        let sealed=try SynqSGN.sealFrame(key:key,callID:id.uuidString,plaintext:clear)
        try transport.send(type:type,to:peerID,callID:id,payload:sealed)
    }
    public func sendText(_ text:String) throws {
        guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { throw OfflineMessageError.invalidPayload }
        try send(SOCMOfflineTransport.text,Data(text.utf8))
    }
    public func sendImage(_ image:Data) throws { try send(SOCMOfflineTransport.image,image) }
    public func sendFile(_ file:Data) throws { try send(SOCMOfflineTransport.file,file) }
    /// Sends an already encoded video frame; camera capture/encoding is owned by the host app.
    public func sendVideoFrame(_ frame:Data) throws { try send(SOCMOfflineTransport.video,frame) }
    public func close() {
        if let subscription { transport.removeFrameListener(subscription); self.subscription=nil }
        key.resetBytes(in:0..<key.count)
    }
    deinit { close() }
    private enum OfflineMessageError:Error { case invalidKey,invalidPayload,payloadTooLarge }
}

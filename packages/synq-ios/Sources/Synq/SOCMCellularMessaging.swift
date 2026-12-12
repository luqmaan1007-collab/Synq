import Foundation

/// Encrypted text/image/file messaging over an established SOCM cellular peer connection.
public final class SOCMCellularMessaging {
    public var onText: ((UUID, String) -> Void)?
    public var onImage: ((UUID, Data) -> Void)?
    public var onFile: ((UUID, Data) -> Void)?
    public var onVideoFrame: ((UUID, Data) -> Void)?
    public var onError: ((Error) -> Void)?

    private let transport: SOCMCellularTransport
    private let peerID: String
    private var frameSubscription: UUID?

    public init(transport: SOCMCellularTransport, peerID: String) {
        self.transport = transport
        self.peerID = peerID
        self.frameSubscription = transport.addFrameListener { [weak self] frame in
            guard let self, frame.from == self.peerID else { return }
            switch frame.type {
            case SOCMCellularTransport.text:
                guard let text = String(data: frame.payload, encoding: .utf8) else {
                    self.onError?(SOCMCellularError.invalidFrame); return
                }
                self.onText?(frame.id, text)
            case SOCMCellularTransport.image:
                self.onImage?(frame.id, frame.payload)
            case SOCMCellularTransport.file:
                self.onFile?(frame.id, frame.payload)
            case SOCMCellularTransport.video:
                self.onVideoFrame?(frame.id, frame.payload)
            default: break
            }
        }
    }

    public func sendText(_ text: String, id: UUID = UUID()) throws {
        try transport.sendText(to: peerID, id: id, text: text)
    }
    public func sendImage(_ image: Data, id: UUID = UUID()) throws {
        try transport.sendImage(to: peerID, id: id, image: image)
    }
    public func sendFile(_ file: Data, id: UUID = UUID()) throws {
        try transport.sendFile(to: peerID, id: id, file: file)
    }
    public func sendVideoFrame(_ encodedFrame: Data, id: UUID = UUID()) throws {
        try transport.sendVideoFrame(to: peerID, id: id, encodedFrame: encodedFrame)
    }

    public func close() {
        if let frameSubscription {
            transport.removeFrameListener(frameSubscription)
            self.frameSubscription = nil
        }
    }

    deinit { close() }
}

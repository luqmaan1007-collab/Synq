import Foundation
import Network

/// Direct, encrypted SOCM transport over a reachable cellular TCP path.
/// No WebRTC, STUN, TURN, relay or Synq-hosted rendezvous service is used.
/// Peers must exchange a reachable host and port out of band.
public final class SOCMCellularTransport {
    public struct Frame {
        public let type: UInt8
        public let sequence: UInt64
        public let from: String
        public let to: String
        public let id: UUID
        public let payload: Data
    }

    public static let invite: UInt8 = 1
    public static let accept: UInt8 = 2
    public static let reject: UInt8 = 3
    public static let end: UInt8 = 4
    public static let audio: UInt8 = 5
    public static let video: UInt8 = 6
    public static let text: UInt8 = 7
    public static let image: UInt8 = 8
    public static let file: UInt8 = 9

    public var onFrame: ((Frame) -> Void)?
    private var frameListeners: [UUID: (Frame) -> Void] = [:]
    @discardableResult public func addFrameListener(_ listener: @escaping (Frame) -> Void) -> UUID {
        let token = UUID(); queue.async { self.frameListeners[token] = listener }; return token
    }
    public func removeFrameListener(_ token: UUID) { queue.async { self.frameListeners.removeValue(forKey: token) } }
    private func dispatchFrame(_ frame: Frame) { onFrame?(frame); frameListeners.values.forEach { $0(frame) } }
    public var onReady: ((UInt16) -> Void)?
    public var onPeerConnected: ((String) -> Void)?
    public var onError: ((Error) -> Void)?

    private let peerID: String
    private let keyForPeer: (String) -> Data?
    private let allowCellular: () -> Bool
    private let queue = DispatchQueue(label: "dev.synq.socm.cellular", qos: .userInitiated)
    private var listener: NWListener?
    private var connections: [String: NWConnection] = [:]
    private var buffers: [ObjectIdentifier: Data] = [:]
    private var sequence: UInt64 = 1
    private let maxPayload = 8 * 1024 * 1024
    private let headerBytes = 38

    public init(peerID: String, keyForPeer: @escaping (String) -> Data?, allowCellular: @escaping () -> Bool = { true }) {
        precondition(!peerID.isEmpty && peerID.utf8.count <= 64)
        self.peerID = peerID
        self.keyForPeer = keyForPeer
        self.allowCellular = allowCellular
    }

    /// Listens on the cellular interface. The port must be shared with a trusted peer out of band.
    public func listen(port: UInt16) throws {
        guard allowCellular() else { throw SOCMCellularError.cellularDisabled }
        guard listener == nil, let endpointPort = NWEndpoint.Port(rawValue: port), port != 0 else {
            throw SOCMCellularError.invalidEndpoint
        }
        let parameters = Self.cellularTCPParameters()
        let listener = try NWListener(using: parameters, on: endpointPort)
        listener.newConnectionHandler = { [weak self] connection in self?.attach(connection, peer: nil) }
        listener.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                self.onReady?(port)
            case .failed(let error):
                self.onError?(error)
            default: break
            }
        }
        self.listener = listener
        listener.start(queue: queue)
    }

    /// Opens a direct connection to a peer's reachable public IPv4/IPv6 address or hostname.
    public func connect(peer remotePeerID: String, host: String, port: UInt16) throws {
        guard allowCellular() else { throw SOCMCellularError.cellularDisabled }
        guard !remotePeerID.isEmpty, remotePeerID != peerID,
              !host.isEmpty, let endpointPort = NWEndpoint.Port(rawValue: port) else {
            throw SOCMCellularError.invalidEndpoint
        }
        queue.async {
            guard self.connections[remotePeerID] == nil else { return }
            let connection = NWConnection(host: NWEndpoint.Host(host), port: endpointPort,
                                          using: Self.cellularTCPParameters())
            self.attach(connection, peer: remotePeerID)
        }
    }

    public func send(type: UInt8, to: String, id: UUID, payload: Data) throws {
        guard allowCellular() else { throw SOCMCellularError.cellularDisabled }
        guard (Self.invite...Self.file).contains(type), payload.count <= maxPayload else {
            throw SOCMCellularError.invalidFrame
        }
        guard let connection = connections[to], let key = keyForPeer(to) else {
            throw SOCMCellularError.peerNotConnected
        }
        let sealed = try SynqSGN.sealFrame(key: key, callID: id.uuidString, plaintext: payload)
        let frame = Frame(type: type, sequence: sequence, from: peerID, to: to, id: id, payload: sealed)
        sequence &+= 1
        let body = try encode(frame)
        var packet = Data()
        Self.appendUInt32(UInt32(body.count), to: &packet)
        packet.append(body)
        connection.send(content: packet, completion: .contentProcessed { [weak self] error in
            if let error { self?.onError?(error) }
        })
    }

    public func sendText(to: String, id: UUID = UUID(), text: String) throws {
        guard !text.isEmpty else { throw SOCMCellularError.invalidFrame }
        try send(type: Self.text, to: to, id: id, payload: Data(text.utf8))
    }
    public func sendImage(to: String, id: UUID = UUID(), image: Data) throws {
        try send(type: Self.image, to: to, id: id, payload: image)
    }
    public func sendFile(to: String, id: UUID = UUID(), file: Data) throws {
        try send(type: Self.file, to: to, id: id, payload: file)
    }
    public func sendVideoFrame(to: String, id: UUID = UUID(), encodedFrame: Data) throws {
        try send(type: Self.video, to: to, id: id, payload: encodedFrame)
    }

    private func attach(_ connection: NWConnection, peer: String?) {
        if let peer, connections[peer] != nil { connection.cancel(); return }
        if let peer { connections[peer] = connection }
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard let self, let connection else { return }
            if case .failed(let error) = state {
                if let peer { self.connections.removeValue(forKey: peer) }
                self.buffers.removeValue(forKey: ObjectIdentifier(connection))
                self.onError?(error)
            }
        }
        connection.start(queue: queue)
        receive(on: connection)
    }

    private func receive(on connection: NWConnection) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: maxPayload + headerBytes + 256) {
            [weak self, weak connection] data, _, complete, error in
            guard let self, let connection else { return }
            if let data, !data.isEmpty {
                let key = ObjectIdentifier(connection)
                var buffer = self.buffers[key] ?? Data()
                buffer.append(data)
                do {
                    while buffer.count >= 4 {
                        let length = Int(Self.readUInt32(buffer, at: 0))
                        guard length >= self.headerBytes + 2 + 28,
                              length <= self.headerBytes + 128 + self.maxPayload + 28 else {
                            throw SOCMCellularError.invalidFrame
                        }
                        guard buffer.count >= length + 4 else { break }
                        let body = Data(buffer[4..<(4 + length)])
                        buffer.removeSubrange(0..<(4 + length))
                        let decoded = try self.decode(body)
                        guard decoded.to == self.peerID else { throw SOCMCellularError.invalidFrame }
                        if self.connections[decoded.from] == nil {
                            self.connections[decoded.from] = connection
                            self.onPeerConnected?(decoded.from)
                        }
                        guard let key = self.keyForPeer(decoded.from) else {
                            throw SOCMCellularError.untrustedPeer
                        }
                        let clear = try SynqSGN.openFrame(key: key, callID: decoded.id.uuidString,
                                                         frame: decoded.payload)
                        self.dispatchFrame(Frame(type: decoded.type, sequence: decoded.sequence,
                                                 from: decoded.from, to: decoded.to,
                                                 id: decoded.id, payload: clear))
                    }
                    self.buffers[key] = buffer
                } catch {
                    self.onError?(error)
                    connection.cancel()
                    self.buffers.removeValue(forKey: key)
                    return
                }
            }
            if let error { self.onError?(error); return }
            if complete { connection.cancel(); return }
            self.receive(on: connection)
        }
    }

    private func encode(_ frame: Frame) throws -> Data {
        let from = Data(frame.from.utf8), to = Data(frame.to.utf8)
        guard (1...64).contains(from.count), (1...64).contains(to.count),
              frame.payload.count <= maxPayload + 28 else { throw SOCMCellularError.invalidFrame }
        var out = Data([83, 79, 67, 77, 1, frame.type, 0, 0])
        Self.appendUInt64(frame.sequence, to: &out)
        out.append(UInt8(from.count)); out.append(UInt8(to.count))
        Self.appendUInt32(UInt32(frame.payload.count), to: &out)
        var uuid = frame.id.uuid
        withUnsafeBytes(of: &uuid) { out.append(contentsOf: $0) }
        out.append(from); out.append(to); out.append(frame.payload)
        return out
    }

    private func decode(_ data: Data) throws -> Frame {
        guard data.count >= headerBytes, Array(data.prefix(4)) == [83, 79, 67, 77], data[4] == 1 else {
            throw SOCMCellularError.invalidFrame
        }
        let type = data[5]
        guard (Self.invite...Self.file).contains(type), data[6] == 0, data[7] == 0 else {
            throw SOCMCellularError.invalidFrame
        }
        let seq = Self.readUInt64(data, at: 8)
        let fromLength = Int(data[16]), toLength = Int(data[17])
        let payloadLength = Int(Self.readUInt32(data, at: 18))
        let rawUUID = data[22..<38]
        let uuidBytes = Array(rawUUID)
        let id = UUID(uuid: (uuidBytes[0],uuidBytes[1],uuidBytes[2],uuidBytes[3],
                             uuidBytes[4],uuidBytes[5],uuidBytes[6],uuidBytes[7],
                             uuidBytes[8],uuidBytes[9],uuidBytes[10],uuidBytes[11],
                             uuidBytes[12],uuidBytes[13],uuidBytes[14],uuidBytes[15]))
        guard (1...64).contains(fromLength), (1...64).contains(toLength),
              payloadLength >= 28, payloadLength <= maxPayload + 28,
              data.count == headerBytes + fromLength + toLength + payloadLength else {
            throw SOCMCellularError.invalidFrame
        }
        let fromStart = headerBytes, toStart = fromStart + fromLength, payloadStart = toStart + toLength
        guard let from = String(data: data[fromStart..<toStart], encoding: .utf8),
              let to = String(data: data[toStart..<payloadStart], encoding: .utf8) else {
            throw SOCMCellularError.invalidFrame
        }
        return Frame(type: type, sequence: seq, from: from, to: to, id: id,
                     payload: Data(data[payloadStart..<data.count]))
    }

    public func close() {
        listener?.cancel(); listener = nil
        connections.values.forEach { $0.cancel() }
        connections.removeAll(); buffers.removeAll(); frameListeners.removeAll()
    }

    private static func cellularTCPParameters() -> NWParameters {
        let parameters = NWParameters.tcp
        parameters.requiredInterfaceType = .cellular
        parameters.prohibitExpensivePaths = false
        parameters.prohibitConstrainedPaths = false
        return parameters
    }
    private static func appendUInt32(_ value: UInt32, to data: inout Data) {
        data.append(UInt8((value >> 24) & 255)); data.append(UInt8((value >> 16) & 255))
        data.append(UInt8((value >> 8) & 255)); data.append(UInt8(value & 255))
    }
    private static func appendUInt64(_ value: UInt64, to data: inout Data) {
        appendUInt32(UInt32(value >> 32), to: &data); appendUInt32(UInt32(value & 0xffffffff), to: &data)
    }
    private static func readUInt32(_ data: Data, at i: Int) -> UInt32 {
        (UInt32(data[i]) << 24) | (UInt32(data[i+1]) << 16) |
        (UInt32(data[i+2]) << 8) | UInt32(data[i+3])
    }
    private static func readUInt64(_ data: Data, at i: Int) -> UInt64 {
        (UInt64(readUInt32(data, at: i)) << 32) | UInt64(readUInt32(data, at: i+4))
    }
}

public enum SOCMCellularError: Error {
    case invalidEndpoint
    case invalidFrame
    case peerNotConnected
    case untrustedPeer
    case cellularDisabled
}

/// Cellular voice-call signalling and Opus media session using SGN-protected SOCM frames.
public final class SOCMCellularCallSession {
    public var onIncomingCall: (() -> Void)?
    public var onEnded: (() -> Void)?
    public var onError: ((Error) -> Void)?
    private let transport: SOCMCellularTransport
    private let peerID: String
    private let callID: UUID
    private var audio: SynqEncryptedSNC?
    private var active = false
    private var frameSubscription: UUID?

    public init(transport: SOCMCellularTransport, peerID: String, callID: UUID = UUID(),
                onIncomingCall: (() -> Void)? = nil, onEnded: (() -> Void)? = nil,
                onError: ((Error) -> Void)? = nil) throws {
        self.transport = transport; self.peerID = peerID; self.callID = callID
        self.onIncomingCall = onIncomingCall; self.onEnded = onEnded; self.onError = onError
        self.audio = try SynqEncryptedSNC(onOpusPacket: { [weak self] packet, timestamp in
            guard let self, self.active else { return }
            var payload = Data()
            for shift in stride(from: 56, through: 0, by: -8) {
                payload.append(UInt8((timestamp >> UInt64(shift)) & 255))
            }
            payload.append(packet)
            do { try self.transport.send(type: SOCMCellularTransport.audio, to: self.peerID,
                                         id: self.callID, payload: payload) }
            catch { self.onError?(error) }
        }, onError: { [weak self] error in self?.onError?(error) })

        frameSubscription = transport.addFrameListener { [weak self] frame in
            guard let self, frame.from == self.peerID, frame.id == self.callID else { return }
            do {
                switch frame.type {
                case SOCMCellularTransport.invite: self.onIncomingCall?()
                case SOCMCellularTransport.accept: try self.startAudio()
                case SOCMCellularTransport.reject, SOCMCellularTransport.end: self.finish()
                case SOCMCellularTransport.audio:
                    guard self.active, frame.payload.count > 8 else { return }
                    let timestamp = frame.payload.prefix(8).reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
                    try self.audio?.receiveOpus(Data(frame.payload.dropFirst(8)), timestampUs: timestamp)
                default: break
                }
            } catch { self.onError?(error) }
        }
    }

    public func call() throws {
        try transport.send(type: SOCMCellularTransport.invite, to: peerID, id: callID, payload: Data())
    }
    public func accept() throws {
        try transport.send(type: SOCMCellularTransport.accept, to: peerID, id: callID, payload: Data())
        try startAudio()
    }
    public func reject() {
        try? transport.send(type: SOCMCellularTransport.reject, to: peerID, id: callID, payload: Data())
        finish()
    }
    public func end() {
        try? transport.send(type: SOCMCellularTransport.end, to: peerID, id: callID, payload: Data())
        finish()
    }
    private func startAudio() throws {
        guard !active else { return }
        try audio?.start()
        active = true
    }
    private func finish() {
        active = false
        audio?.stop()
        audio = nil
        if let frameSubscription { transport.removeFrameListener(frameSubscription); self.frameSubscription = nil }
        onEnded?()
    }
}

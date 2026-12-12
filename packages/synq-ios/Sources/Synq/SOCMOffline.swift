import Foundation
import Network
import AVFoundation

/// SOCM (Synq Offline Calling Method): direct Bonjour/TCP peer transport.
/// No WebRTC, central server, STUN, TURN, VPS or Synq-hosted address is used.
public final class SOCMOfflineTransport {
    public struct Frame {
        public let type: UInt8
        public let sequence: UInt64
        public let from: String
        public let to: String
        public let callID: UUID
        public let payload: Data
    }

    public static let invite: UInt8 = 1
    public static let accept: UInt8 = 2
    public static let reject: UInt8 = 3
    public static let end: UInt8 = 4
    public static let audio: UInt8 = 5
    public static let message: UInt8 = 6
    public static let file: UInt8 = 7
    public static let image: UInt8 = 8
    public static let proximity: UInt8 = 9
    public static let voidmesh: UInt8 = 10
    public var onFrame: ((Frame) -> Void)?
    public var onPeerFound: ((String) -> Void)?
    public var onListeningPort: ((UInt16) -> Void)?
    public var onError: ((Error) -> Void)?
    /// Return the 32-byte shared contact key for the peer; coordinates are never sent in clear text.
    public var proximityKeyProvider: ((String) -> Data?)?

    private let peerID: String
    private let queue = DispatchQueue(label: "dev.synq.socm.transport")
    private var listener: NWListener?
    private var browser: NWBrowser?
    private var connections: [String: NWConnection] = [:]
    private var buffers: [ObjectIdentifier: Data] = [:]
    private var sequence: UInt64 = 1
    private var localProximityPoint: SOCMProximity.Point?
    private var approvedPeers = Set<String>()
    private var proximityHelloSent = Set<String>()
    private var frameListeners: [UUID: (Frame) -> Void] = [:]
    private let listenerLock = NSLock()
    private let approvalLock = NSLock()
    private let maxPayload = 60 * 1024
    private let headerBytes = 38

    public init(peerID: String) {
        precondition(!peerID.isEmpty && peerID.utf8.count <= 40, "SOCM discovery IDs must be at most 40 UTF-8 bytes")
        self.peerID = peerID
    }

    /// Set a fresh, user-consented location before discovery starts.
    public func setLocalProximityPoint(_ point: SOCMProximity.Point) throws {
        guard listener == nil, point.latitude.isFinite, point.longitude.isFinite,
              abs(point.latitude) <= 90, abs(point.longitude) <= 180 else { throw SOCMError.invalidFrame }
        localProximityPoint = point
    }

    @discardableResult
    public func addFrameListener(_ listener: @escaping (Frame) -> Void) -> UUID {
        let id = UUID()
        listenerLock.lock()
        frameListeners[id] = listener
        listenerLock.unlock()
        return id
    }

    public func removeFrameListener(_ id: UUID) {
        listenerLock.lock()
        frameListeners.removeValue(forKey: id)
        listenerLock.unlock()
    }

    private func dispatchFrame(_ frame: Frame) {
        onFrame?(frame)
        listenerLock.lock()
        let listeners = Array(frameListeners.values)
        listenerLock.unlock()
        listeners.forEach { $0(frame) }
    }

    public func start() throws {
        guard listener == nil else { return }
        guard localProximityPoint != nil, proximityKeyProvider != nil else { throw SOCMError.proximityUnavailable }
        let tcp = NWParameters.tcp
        let listener = try NWListener(using: tcp)
        let encodedID = Data(peerID.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        listener.service = NWListener.Service(name: "socm-" + encodedID, type: "_synq-socm._tcp")
        listener.newConnectionHandler = { [weak self] connection in self?.attach(connection, peer: nil) }
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready: if let port = listener.port?.rawValue { self?.onListeningPort?(port) }
            case .failed(let error): self?.onError?(error)
            default: break
            }
        }
        self.listener = listener
        listener.start(queue: queue)

        let browser = NWBrowser(for: .bonjour(type: "_synq-socm._tcp", domain: nil), using: tcp)
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            guard let self else { return }
            for result in results {
                guard case let .service(name, _, _, _) = result.endpoint,
                      name.hasPrefix("socm-"),
                      let remote = Self.decodePeerName(String(name.dropFirst(5))),
                      remote != self.peerID else { continue }
                if self.connections[remote] == nil {
                    self.attach(NWConnection(to: result.endpoint, using: tcp), peer: remote)
                }
            }
        }
        browser.stateUpdateHandler = { [weak self] state in
            if case .failed(let error) = state { self?.onError?(error) }
        }
        self.browser = browser
        browser.start(queue: queue)
    }

    public func send(type: UInt8, to: String, callID: UUID, payload: Data = Data()) throws {
        guard (Self.invite...Self.voidmesh).contains(type), payload.count <= maxPayload else { throw SOCMError.invalidFrame }
        approvalLock.lock()
        let isApproved = approvedPeers.contains(to)
        approvalLock.unlock()
        if type != Self.proximity && !isApproved { throw SOCMError.peerNotConnected }
        guard let connection = connections[to] else { throw SOCMError.peerNotConnected }
        let body = try encode(Frame(type: type, sequence: sequence, from: peerID, to: to, callID: callID, payload: payload))
        sequence &+= 1
        var packet = Data()
        appendUInt32(UInt32(body.count), to: &packet)
        packet.append(body)
        connection.send(content: packet, completion: .contentProcessed { [weak self] error in
            if let error { self?.onError?(error) }
        })
    }

    /// Send an authenticated encrypted text message to an already-connected SOCM peer.
    public func sendMessage(_ text: String, to peer: String, sessionKey: Data) throws {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, sessionKey.count == 32 else { throw SOCMError.invalidFrame }
        let id = UUID()
        let sealed = try SynqSGN.sealFrame(key: sessionKey, callID: id.uuidString, plaintext: Data(text.utf8))
        try send(type: Self.message, to: peer, callID: id, payload: sealed)
    }

    public func openMessage(_ frame: Frame, sessionKey: Data) throws -> String {
        guard frame.type == Self.message else { throw SOCMError.invalidFrame }
        let clear = try SynqSGN.openFrame(key: sessionKey, callID: frame.callID.uuidString, frame: frame.payload)
        guard let text = String(data: clear, encoding: .utf8) else { throw SOCMError.invalidFrame }
        return text
    }

    /// Send one encrypted file/image chunk. Callers must chunk assets larger than the frame limit.
    public func sendAttachment(_ data: Data, to peer: String, isImage: Bool, sessionKey: Data) throws {
        guard !data.isEmpty, data.count <= maxPayload - 28, sessionKey.count == 32 else { throw SOCMError.invalidFrame }
        let id = UUID()
        let sealed = try SynqSGN.sealFrame(key: sessionKey, callID: id.uuidString, plaintext: data)
        try send(type: isImage ? Self.image : Self.file, to: peer, callID: id, payload: sealed)
    }

    public func openAttachment(_ frame: Frame, sessionKey: Data) throws -> Data {
        guard frame.type == Self.file || frame.type == Self.image else { throw SOCMError.invalidFrame }
        return try SynqSGN.openFrame(key: sessionKey, callID: frame.callID.uuidString, frame: frame.payload)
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
        if let peer { sendProximityHello(to: peer) }
        receive(on: connection, peer: peer)
    }

    private func receive(on connection: NWConnection, peer: String?) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_540) { [weak self, weak connection] data, _, complete, error in
            guard let self, let connection else { return }
            if let data, !data.isEmpty {
                let key = ObjectIdentifier(connection)
                var buffer = self.buffers[key] ?? Data()
                buffer.append(data)
                do {
                    while buffer.count >= 4 {
                        let length = Int(Self.readUInt32(buffer, at: 0))
                        guard length >= self.headerBytes + 2, length <= self.headerBytes + 128 + self.maxPayload else { throw SOCMError.invalidFrame }
                        guard buffer.count >= length + 4 else { break }
                        let body = Data(buffer[4..<(4 + length)])
                        buffer.removeSubrange(0..<(4 + length))
                        let frame = try self.decode(body)
                        guard frame.to == self.peerID else { continue }
                        if self.connections[frame.from] == nil { self.connections[frame.from] = connection }
                        if frame.type == Self.proximity {
                            try self.acceptProximityFrame(frame, connection: connection)
                        } else {
                            guard self.approvedPeers.contains(frame.from) else { throw SOCMError.peerNotConnected }
                            self.dispatchFrame(frame)
                        }
                    }
                    self.buffers[key] = buffer
                } catch { self.onError?(error); connection.cancel(); self.buffers.removeValue(forKey: key); return }
            }
            if let error { self.onError?(error); return }
            if complete { connection.cancel(); return }
            self.receive(on: connection, peer: peer)
        }
    }

    private func encode(_ frame: Frame) throws -> Data {
        let from = Data(frame.from.utf8), to = Data(frame.to.utf8)
        guard (1...64).contains(from.count), (1...64).contains(to.count), frame.payload.count <= maxPayload else { throw SOCMError.invalidFrame }
        var out = Data([83, 79, 67, 77, 1, frame.type, 0, 0])
        appendUInt64(frame.sequence, to: &out)
        out.append(UInt8(from.count)); out.append(UInt8(to.count))
        appendUInt32(UInt32(frame.payload.count), to: &out)
        var uuid = frame.callID.uuid
        withUnsafeBytes(of: &uuid) { out.append(contentsOf: $0) }
        out.append(from); out.append(to); out.append(frame.payload)
        return out
    }

    private func decode(_ data: Data) throws -> Frame {
        guard data.count >= headerBytes, Array(data.prefix(4)) == [83,79,67,77], data[4] == 1 else { throw SOCMError.invalidFrame }
        let type = data[5]
        guard (Self.invite...Self.proximity).contains(type), data[6] == 0, data[7] == 0 else { throw SOCMError.invalidFrame }
        let seq = Self.readUInt64(data, at: 8)
        let fromLength = Int(data[16]), toLength = Int(data[17]), payloadLength = Int(Self.readUInt32(data, at: 18))
        guard (1...64).contains(fromLength), (1...64).contains(toLength), payloadLength <= maxPayload,
              data.count == headerBytes + fromLength + toLength + payloadLength else { throw SOCMError.invalidFrame }
        let rawUUID = data[22..<38]
        let uuid = rawUUID.withUnsafeBytes { p -> UUID in
            let b = p.bindMemory(to: UInt8.self)
            return UUID(uuid: (b[0],b[1],b[2],b[3],b[4],b[5],b[6],b[7],b[8],b[9],b[10],b[11],b[12],b[13],b[14],b[15]))
        }
        let fromStart = headerBytes, toStart = fromStart + fromLength, payloadStart = toStart + toLength
        guard let from = String(data: data[fromStart..<toStart], encoding: .utf8),
              let to = String(data: data[toStart..<payloadStart], encoding: .utf8) else { throw SOCMError.invalidFrame }
        return Frame(type: type, sequence: seq, from: from, to: to, callID: uuid, payload: data[payloadStart..<data.count])
    }

    private func sendProximityHello(to peer: String) {
        guard let point = localProximityPoint, proximityHelloSent.insert(peer).inserted else { return }
        guard let key = proximityKeyProvider?(peer), key.count == 32 else {
            onError?(SOCMError.proximityKeyUnavailable)
            return
        }
        var clear = Data()
        appendUInt64(point.latitude.bitPattern, to: &clear)
        appendUInt64(point.longitude.bitPattern, to: &clear)
        let id = UUID()
        do {
            let sealed = try SynqSGN.sealFrame(key: key, callID: id.uuidString, plaintext: clear)
            try send(type: Self.proximity, to: peer, callID: id, payload: sealed)
        } catch { onError?(error) }
    }

    private func acceptProximityFrame(_ frame: Frame, connection: NWConnection) throws {
        guard let local = localProximityPoint,
              let key = proximityKeyProvider?(frame.from), key.count == 32 else { throw SOCMError.proximityUnavailable }
        let clear = try SynqSGN.openFrame(key: key, callID: frame.callID.uuidString, frame: frame.payload)
        guard clear.count == 16 else { throw SOCMError.invalidFrame }
        let remote = SOCMProximity.Point(
            latitude: Double(bitPattern: Self.readUInt64(clear, at: 0)),
            longitude: Double(bitPattern: Self.readUInt64(clear, at: 8))
        )
        guard SOCMProximity().isWithinRange(local: local, remote: remote) else {
            connections.removeValue(forKey: frame.from)
            connection.cancel()
            throw SOCMError.outsideProximityRange
        }
        approvalLock.lock()
        let firstApproval = approvedPeers.insert(frame.from).inserted
        approvalLock.unlock()
        sendProximityHello(to: frame.from)
        if firstApproval { onPeerFound?(frame.from) }
    }

    /// Connect a known, reachable peer on cellular and reuse SOCM's call/message frame pipeline.
    public func connectCellularPeer(host: String, port: UInt16, peerID: String, policy: SOCMMobileDataPolicy) throws {
        switch policy.decision {
        case .allow: break
        case .deny: throw SOCMCellularTransport.TransportError.cellularDenied
        case .ask: throw SOCMCellularTransport.TransportError.consentRequired
        }
        guard !host.isEmpty, port > 0, connections[peerID] == nil,
              let nwPort = NWEndpoint.Port(rawValue: port) else { throw SOCMError.invalidFrame }
        let parameters = policy.makeTCPParameters()
        parameters.requiredInterfaceType = .cellular
        let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(host), port: nwPort)
        attach(NWConnection(to: endpoint, using: parameters), peer: peerID)
    }

    public func stop() {
        browser?.cancel(); browser = nil
        listener?.cancel(); listener = nil
        connections.values.forEach { $0.cancel() }
        connections.removeAll(); buffers.removeAll(); proximityHelloSent.removeAll()
        approvalLock.lock(); approvedPeers.removeAll(); approvalLock.unlock()
        listenerLock.lock(); frameListeners.removeAll(); listenerLock.unlock()
    }

    private static func decodePeerName(_ value: String) -> String? {
        var base = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base.count % 4 != 0 { base.append("=") }
        guard let data = Data(base64Encoded: base), let id = String(data: data, encoding: .utf8), !id.isEmpty, id.utf8.count <= 64 else { return nil }
        return id
    }
    private func appendUInt32(_ value: UInt32, to data: inout Data) {
        data.append(UInt8((value >> 24) & 255)); data.append(UInt8((value >> 16) & 255))
        data.append(UInt8((value >> 8) & 255)); data.append(UInt8(value & 255))
    }
    private func appendUInt64(_ value: UInt64, to data: inout Data) {
        appendUInt32(UInt32(value >> 32), to: &data); appendUInt32(UInt32(value & 0xffffffff), to: &data)
    }
    private static func readUInt32(_ data: Data, at i: Int) -> UInt32 {
        (UInt32(data[i]) << 24) | (UInt32(data[i+1]) << 16) | (UInt32(data[i+2]) << 8) | UInt32(data[i+3])
    }
    private static func readUInt64(_ data: Data, at i: Int) -> UInt64 {
        (UInt64(readUInt32(data, at: i)) << 32) | UInt64(readUInt32(data, at: i+4))
    }
    private enum SOCMError: Error { case invalidFrame, peerNotConnected, proximityUnavailable, proximityKeyUnavailable, outsideProximityRange }
}

/// Offline, end-to-end encrypted Opus voice call over SOCM's local peer connection.
public final class SOCMOfflineCallSession {
    public private(set) var callID: UUID?
    public var onIncomingCall: (() -> Void)?
    public var onEnded: (() -> Void)?
    public var onError: ((Error) -> Void)?
    private let transport: SOCMOfflineTransport
    private let peerID: String
    private var key: Data
    private var audio: SynqEncryptedSNC?
    private var active = false

    public init(transport: SOCMOfflineTransport, peerID: String, callID: UUID? = nil,
                sessionKey: Data, onIncomingCall: (() -> Void)? = nil,
                onEnded: (() -> Void)? = nil, onError: ((Error) -> Void)? = nil) throws {
        guard sessionKey.count == 32 else { throw CallError.invalidKey }
        self.transport = transport; self.peerID = peerID; self.callID = callID; self.key = sessionKey
        self.onIncomingCall = onIncomingCall; self.onEnded = onEnded; self.onError = onError
        let audio = try SynqEncryptedSNC(onOpusPacket: { [weak self] packet, timestamp in
            guard let self, self.active, let callID = self.callID else { return }
            do {
                var clear = Data(); self.appendTimestamp(timestamp, to: &clear); clear.append(packet)
                let sealed = try SynqSGN.sealFrame(key: self.key, callID: callID.uuidString, plaintext: clear)
                try self.transport.send(type: SOCMOfflineTransport.audio, to: self.peerID, callID: callID, payload: sealed)
            } catch { self.onError?(error) }
        }, onError: { [weak self] error in self?.onError?(error) })
        self.audio = audio
        transport.onFrame = { [weak self] frame in
            guard let self, frame.from == self.peerID else { return }
            if frame.type == SOCMOfflineTransport.invite && self.callID == nil { self.callID = frame.callID }
            guard frame.callID == self.callID else { return }
            do {
                switch frame.type {
                case SOCMOfflineTransport.invite: self.onIncomingCall?()
                case SOCMOfflineTransport.accept: try self.startAudio()
                case SOCMOfflineTransport.reject, SOCMOfflineTransport.end: self.finish()
                case SOCMOfflineTransport.audio:
                    guard self.active else { return }
                    let clear = try SynqSGN.openFrame(key: self.key, callID: frame.callID.uuidString, frame: frame.payload)
                    guard clear.count > 8 else { throw CallError.invalidFrame }
                    let timestamp = Self.readTimestamp(clear)
                    try self.audio?.receiveOpus(Data(clear.dropFirst(8)), timestampUs: timestamp)
                default: break
                }
            } catch { self.onError?(error) }
        }
    }

    private func currentCallID() -> UUID { if let callID { return callID }; let value = UUID(); callID = value; return value }
    public func call() throws { try transport.send(type: SOCMOfflineTransport.invite, to: peerID, callID: currentCallID()) }
    public func accept() throws { try transport.send(type: SOCMOfflineTransport.accept, to: peerID, callID: currentCallID()); try startAudio() }
    public func reject() { try? transport.send(type: SOCMOfflineTransport.reject, to: peerID, callID: currentCallID()); finish() }
    public func end() { try? transport.send(type: SOCMOfflineTransport.end, to: peerID, callID: currentCallID()); finish() }
    private func startAudio() throws { guard !active else { return }; try audio?.start(); active = true }
    private func finish() {
        active = false; audio?.stop(); audio = nil; key.resetBytes(in: 0..<key.count); onEnded?()
    }
    private func appendTimestamp(_ value: UInt64, to data: inout Data) {
        for shift in stride(from: 56, through: 0, by: -8) { data.append(UInt8((value >> UInt64(shift)) & 255)) }
    }
    private static func readTimestamp(_ data: Data) -> UInt64 {
        data.prefix(8).reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
    }
    private enum CallError: Error { case invalidKey, invalidFrame }
}


/// Encrypted SOCM messaging session sharing the same approved peer transport as voice calls.
public final class SOCMOfflineMessagingSession {
    public var onMessage: ((String) -> Void)?
    public var onAttachment: ((_ isImage: Bool, _ data: Data) -> Void)?
    public var onError: ((Error) -> Void)?
    private let transport: SOCMOfflineTransport
    private let peerID: String
    private var key: Data
    private var listenerID: UUID?

    public init(transport: SOCMOfflineTransport, peerID: String, sessionKey: Data) throws {
        guard sessionKey.count == 32 else { throw SOCMMessageError.invalidKey }
        self.transport = transport
        self.peerID = peerID
        self.key = sessionKey
        self.listenerID = transport.addFrameListener { [weak self] frame in
            guard let self, frame.from == self.peerID else { return }
            do {
                switch frame.type {
                case SOCMOfflineTransport.message:
                    self.onMessage?(try self.transport.openMessage(frame, sessionKey: self.key))
                case SOCMOfflineTransport.file, SOCMOfflineTransport.image:
                    let clear = try self.transport.openAttachment(frame, sessionKey: self.key)
                    self.onAttachment?(frame.type == SOCMOfflineTransport.image, clear)
                default: break
                }
            } catch { self.onError?(error) }
        }
    }

    public func sendMessage(_ text: String) throws {
        try transport.sendMessage(text, to: peerID, sessionKey: key)
    }

    public func sendFileChunk(_ data: Data) throws {
        try transport.sendAttachment(data, to: peerID, isImage: false, sessionKey: key)
    }

    public func sendImageChunk(_ data: Data) throws {
        try transport.sendAttachment(data, to: peerID, isImage: true, sessionKey: key)
    }

    public func close() {
        if let listenerID { transport.removeFrameListener(listenerID) }
        listenerID = nil
        key.resetBytes(in: 0..<key.count)
    }

    deinit { close() }
}

private enum SOCMMessageError: Error { case invalidKey }

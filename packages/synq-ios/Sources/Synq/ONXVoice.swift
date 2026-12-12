import Foundation
import Network
import CryptoKit

/// ODC/1 UDP voice transport. Audio payloads must be SGN-encrypted before sending.
public final class ONXVoice {
    private let host: NWEndpoint.Host
    private let port: NWEndpoint.Port
    private let deviceID: String
    private let token: Data
    private let queue = DispatchQueue(label: "dev.synq.onx.voice")
    private var connection: NWConnection?
    private var sequence: UInt32 = UInt32(truncatingIfNeeded: UInt64(Date().timeIntervalSince1970 * 1000))
    public var onFrame: ((String, String, Data) -> Void)?

    public init(host: String, port: UInt16 = 8089, deviceID: String, token: String) {
        self.host = NWEndpoint.Host(host); self.port = NWEndpoint.Port(rawValue: port)!; self.deviceID = deviceID
        self.token = Data(token.utf8)
    }
    public func start() {
        precondition((1...64).contains(deviceID.utf8.count) && token.count >= 16)
        let c = NWConnection(host: host, port: port, using: .udp); connection = c
        c.stateUpdateHandler = { [weak self] state in
            if case .ready = state { self?.send(type: 1, to: "", callID: UUID(), payload: Data()); self?.receive() }
        }
        c.start(queue: queue)
    }
    public func sendFrame(to: String, callID: String, encryptedFrame: Data) {
        guard let id = UUID(uuidString: callID), (1...64).contains(to.utf8.count), encryptedFrame.count <= 1100 else { return }
        send(type: 2, to: to, callID: id, payload: encryptedFrame)
    }
    private func send(type: UInt8, to: String, callID: UUID, payload: Data) {
        queue.async { [weak self] in
            guard let self, let c = self.connection, (1...64).contains(self.deviceID.utf8.count), to.utf8.count <= 64, payload.count <= 1100 else { return }
            let data = Self.encode(type: type, from: self.deviceID, to: to, sequence: self.sequence, callID: callID, payload: payload, key: self.token)
            self.sequence &+= 1
            c.send(content: data, completion: .contentProcessed { _ in })
        }
    }
    private func receive() {
        connection?.receiveMessage { [weak self] data, _, _, _ in
            guard let self else { return }
            if let data, let f = try? Self.decode(data, key: self.token), f.type == 2, f.to == self.deviceID {
                self.onFrame?(f.from, f.callID.uuidString, f.payload)
            }
            self.receive()
        }
    }
    public func stop() { connection?.cancel(); connection = nil }

    private struct Frame { let type: UInt8; let from: String; let to: String; let callID: UUID; let payload: Data }
    private static func encode(type: UInt8, from: String, to: String, sequence: UInt32, callID: UUID, payload: Data, key: Data) -> Data {
        let f = Data(from.utf8), t = Data(to.utf8)
        precondition((type == 1 || type == 2) && (1...64).contains(f.count) && t.count <= 64 && payload.count <= 1100 && key.count >= 16)
        var body = Data([79, 78, 88, 68, 1, type, UInt8(f.count), UInt8(t.count)])
        body.appendBE(sequence)
        var uuid = callID.uuid; withUnsafeBytes(of: &uuid) { body.append(contentsOf: $0) }
        body.appendBE(UInt16(payload.count)); body.append(f); body.append(t); body.append(payload)
        let tag = HMAC<SHA256>.authenticationCode(for: body, using: SymmetricKey(data: key))
        body.append(contentsOf: tag); return body
    }
    private static func decode(_ data: Data, key: Data) throws -> Frame {
        guard data.count >= 62, Array(data.prefix(5)) == [79, 78, 88, 68, 1], key.count >= 16 else { throw ODCError.invalid }
        let fl = Int(data[6]), tl = Int(data[7]), pl = Int(data[28]) << 8 | Int(data[29])
        guard (1...64).contains(fl), tl <= 64, pl <= 1100, data.count == 30 + fl + tl + pl + 32 else { throw ODCError.invalid }
        let body = data.prefix(data.count - 32), supplied = data.suffix(32)
        let expected = HMAC<SHA256>.authenticationCode(for: body, using: SymmetricKey(data: key))
        guard Data(expected).constantTimeEquals(Data(supplied)) else { throw ODCError.authentication }
        let fromStart = 30, toStart = fromStart + fl, payloadStart = toStart + tl
        guard let from = String(data: data[fromStart..<toStart], encoding: .utf8), let to = String(data: data[toStart..<payloadStart], encoding: .utf8) else { throw ODCError.invalid }
        let rawUUID = data[12..<28]
        let uuid = rawUUID.withUnsafeBytes { p -> UUID in
            let b = p.bindMemory(to: UInt8.self); return UUID(uuid: (b[0],b[1],b[2],b[3],b[4],b[5],b[6],b[7],b[8],b[9],b[10],b[11],b[12],b[13],b[14],b[15]))
        }
        let type = data[5]; guard type == 1 || type == 2 else { throw ODCError.invalid }
        return Frame(type: type, from: from, to: to, callID: uuid, payload: data[payloadStart..<(payloadStart + pl)])
    }
    private enum ODCError: Error { case invalid, authentication }
}
private extension Data {
    mutating func appendBE<T: FixedWidthInteger>(_ value: T) { var v = value.bigEndian; Swift.withUnsafeBytes(of: &v) { append(contentsOf: $0) } }
    func constantTimeEquals(_ other: Data) -> Bool { guard count == other.count else { return false }; return zip(self, other).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0 }
}

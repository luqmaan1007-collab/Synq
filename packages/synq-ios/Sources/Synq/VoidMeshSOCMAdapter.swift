import Foundation

/// Adapts SOCM's approved direct TCP peer connection to bounded VoidMesh byte frames.
/// The outer SOCM record is only a local transport envelope; VMSH bytes remain end-to-end.
public final class VoidMeshSOCMAdapter {
    public var onBytes: ((Data) -> Void)?
    public var onError: ((Error) -> Void)?
    private let transport: SOCMOfflineTransport
    private let localPeerID: String
    private let remotePeerID: String
    private let transportCallID: UUID
    private var listenerID: UUID? = nil
    private let lock = NSLock()
    private struct Assembly {
        let total: Int
        let count: Int
        let createdAt: Date
        var chunks: [Data?]
    }
    private var assemblies: [String: Assembly] = [:]

    public init(transport: SOCMOfflineTransport, localPeerID: String, remotePeerID: String, transportCallID: UUID = UUID()) {
        self.transport = transport
        self.localPeerID = localPeerID
        self.remotePeerID = remotePeerID
        self.transportCallID = transportCallID
        self.listenerID = transport.addFrameListener { [weak self] frame in
            guard let self, frame.type == SOCMOfflineTransport.voidmesh,
                  frame.from == remotePeerID, frame.to == localPeerID else { return }
            do { try self.accept(frame.payload) } catch { self.onError?(error) }
        }
    }

    public func send(_ frame: Data) throws {
        guard !frame.isEmpty, frame.count <= Self.maxFrameBytes else { throw AdapterError.frameTooLarge }
        let transferID = UUID().uuidString
        let count = (frame.count + Self.chunkBytes - 1) / Self.chunkBytes
        guard count > 0 && count <= Self.maxChunks else { throw AdapterError.invalidFragment }
        for index in 0..<count {
            let start = index * Self.chunkBytes
            let end = min(frame.count, start + Self.chunkBytes)
            var record = Data(Self.magic)
            record.append(contentsOf: transferID.utf8)
            Self.appendBE(UInt32(frame.count), to: &record)
            Self.appendBE(UInt16(count), to: &record)
            Self.appendBE(UInt16(index), to: &record)
            record.append(frame.subdata(in: start..<end))
            try transport.send(type: SOCMOfflineTransport.voidmesh, to: remotePeerID, callID: transportCallID, payload: record)
        }
    }

    private func accept(_ record: Data) throws {
        let bytes = [UInt8](record)
        guard bytes.count >= Self.headerBytes, Array(bytes[0..<4]) == Self.magic else { throw AdapterError.invalidFragment }
        let id = String(decoding: bytes[4..<40], as: UTF8.self)
        let total = Int(Self.readBE32(bytes, 40))
        let count = Int(Self.readBE16(bytes, 44))
        let index = Int(Self.readBE16(bytes, 46))
        guard total > 0, total <= Self.maxFrameBytes, count > 0, count <= Self.maxChunks,
              index < count, bytes.count - Self.headerBytes <= Self.chunkBytes else { throw AdapterError.invalidFragment }
        lock.lock()
        let now = Date()
        assemblies = assemblies.filter { now.timeIntervalSince($0.value.createdAt) <= Self.maxAge }
        if assemblies[id] == nil && assemblies.count >= Self.maxAssemblies, let oldest = assemblies.min(by: { $0.value.createdAt < $1.value.createdAt })?.key {
            assemblies.removeValue(forKey: oldest)
        }
        var assembly = assemblies[id] ?? Assembly(total: total, count: count, createdAt: now, chunks: Array(repeating: nil, count: count))
        guard assembly.total == total, assembly.count == count else { lock.unlock(); throw AdapterError.invalidFragment }
        assembly.chunks[index] = record.subdata(in: Self.headerBytes..<record.count)
        let complete: Data?
        if assembly.chunks.allSatisfy({ $0 != nil }) {
            let parts = assembly.chunks.compactMap { $0 }
            guard parts.reduce(0, { $0 + $1.count }) == total else { assemblies.removeValue(forKey: id); lock.unlock(); throw AdapterError.invalidFragment }
            complete = parts.reduce(into: Data()) { $0.append($1) }
            assemblies.removeValue(forKey: id)
        } else {
            complete = nil
            assemblies[id] = assembly
        }
        lock.unlock()
        if let complete { onBytes?(complete) }
    }

    public func close() {
        if let listenerID { transport.removeFrameListener(listenerID) }
        lock.lock(); assemblies.removeAll(); lock.unlock()
        onBytes = nil
    }
    deinit { close() }

    private enum AdapterError: Error { case frameTooLarge, invalidFragment }
    private static let magic: [UInt8] = [0x56, 0x4d, 0x46, 0x31] // VMF1
    private static let headerBytes = 48
    private static let chunkBytes = 48 * 1024
    private static let maxChunks = 64
    private static let maxAssemblies = 8
    private static let maxAge: TimeInterval = 10
    private static let maxFrameBytes = 2 * 1024 * 1024 + 18 + 192
    private static func appendBE<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
        var big = value.bigEndian
        withUnsafeBytes(of: &big) { data.append(contentsOf: $0) }
    }
    private static func readBE16(_ b: [UInt8], _ i: Int) -> UInt16 { (UInt16(b[i]) << 8) | UInt16(b[i+1]) }
    private static func readBE32(_ b: [UInt8], _ i: Int) -> UInt32 { (UInt32(b[i]) << 24) | (UInt32(b[i+1]) << 16) | (UInt32(b[i+2]) << 8) | UInt32(b[i+3]) }
}

import Foundation

/// Synq media fragment format shared with Android and Web. SGN seals each fragment independently.
public enum SynqMediaStream: UInt8 { case audio = 1, video = 2 }
public struct SynqMediaUnit { public let stream: SynqMediaStream; public let frameID: UInt32; public let timestampUs: UInt64; public let keyFrame: Bool; public let bytes: Data }
public enum SynqMediaFragments {
    private static let header = 18
    private static let maxPart = 1054 // header + body + AES-GCM envelope <= ODC 1100
    public static func split(stream: SynqMediaStream, frameID: UInt32, timestampUs: UInt64, keyFrame: Bool, data: Data) -> [Data] {
        precondition(!data.isEmpty && data.count <= 2 * 1024 * 1024)
        let count = (data.count + maxPart - 1) / maxPart
        return (0..<count).map { index in
            let start = index * maxPart, end = min(data.count, start + maxPart)
            var out = Data([83, 78, 77, 49, stream.rawValue, keyFrame ? 1 : 0])
            out.appendBE(frameID); out.appendBE(UInt16(index)); out.appendBE(UInt16(count)); out.appendBE(UInt32(truncatingIfNeeded: timestampUs))
            out.append(data[start..<end]); return out
        }
    }
    fileprivate static func parse(_ data: Data) -> Part? {
        guard data.count > header, data.prefix(4) == Data([83,78,77,49]), let stream = SynqMediaStream(rawValue: data[4]), data[5] <= 1 else { return nil }
        let id = data.readBE(UInt32.self, at: 6), index = data.readBE(UInt16.self, at: 10), count = data.readBE(UInt16.self, at: 12), ts = data.readBE(UInt32.self, at: 14)
        guard count > 0, count <= 2048, index < count else { return nil }
        return Part(stream: stream, frameID: id, index: Int(index), count: Int(count), timestampUs: UInt64(ts), keyFrame: data[5] == 1, bytes: Data(data.dropFirst(header)))
    }
    fileprivate struct Part { let stream: SynqMediaStream; let frameID: UInt32; let index: Int; let count: Int; let timestampUs: UInt64; let keyFrame: Bool; let bytes: Data }
}

/// Reassembly is bounded to 16 concurrent frames, 2 MiB per frame and a 3-second lifetime.
public final class SynqMediaReassembler {
    private struct Key: Hashable { let stream: UInt8; let id: UInt32 }
    private struct Entry { let count: Int; let timestamp: UInt64; let key: Bool; let created: Date; var chunks: [Data?]; var total = 0 }
    private var entries: [Key: Entry] = [:]; private let lock = NSLock()
    public init() {}
    public func add(_ bytes: Data) -> SynqMediaUnit? {
        guard let part = SynqMediaFragments.parse(bytes) else { return nil }
        lock.lock(); defer { lock.unlock() }
        let now = Date(); entries = entries.filter { now.timeIntervalSince($0.value.created) < 3 }
        let key = Key(stream: part.stream.rawValue, id: part.frameID)
        var e = entries[key] ?? Entry(count: part.count, timestamp: part.timestampUs, key: part.keyFrame, created: now, chunks: Array(repeating: nil, count: part.count))
        guard e.count == part.count, e.timestamp == part.timestampUs, e.key == part.keyFrame else { entries.removeValue(forKey: key); return nil }
        if e.chunks[part.index] == nil { e.total += part.bytes.count; guard e.total <= 2 * 1024 * 1024 else { entries.removeValue(forKey: key); return nil }; e.chunks[part.index] = part.bytes }
        guard e.chunks.allSatisfy({ $0 != nil }) else { entries[key] = e; if entries.count > 16, let oldest = entries.min(by: { $0.value.created < $1.value.created })?.key { entries.removeValue(forKey: oldest) }; return nil }
        entries.removeValue(forKey: key); var data = Data(); e.chunks.forEach { data.append($0!) }
        return SynqMediaUnit(stream: part.stream, frameID: part.frameID, timestampUs: part.timestampUs, keyFrame: part.keyFrame, bytes: data)
    }
}
private extension Data {
    mutating func appendBE<T: FixedWidthInteger>(_ value: T) { var v = value.bigEndian; Swift.withUnsafeBytes(of: &v) { append(contentsOf: $0) } }
    func readBE<T: FixedWidthInteger>(_ type: T.Type, at offset: Int) -> T { withUnsafeBytes { raw in raw.loadUnaligned(fromByteOffset: offset, as: T.self).bigEndian } }
}

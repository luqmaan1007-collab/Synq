import Foundation

/// Synq Pulse v1 binary frame codec. Encrypt payload bytes before sending them.
public enum SynqPulse {
    public static let version: UInt8 = 1
    public static let typeData: UInt8 = 1
    public static let typeAck: UInt8 = 2
    public static let typePing: UInt8 = 3
    public static let typePong: UInt8 = 4
    public static let maxIDBytes = 64
    public static let maxPayloadBytes = 1_048_576
    private static let magic = Data([0x53, 0x50, 0x55, 0x4c])
    private static let headerBytes = 18

    public struct Frame {
        public let type: UInt8
        public let sequence: UInt32
        public let from: String
        public let to: String
        public let payload: Data
        public let flags: UInt8

        public init(type: UInt8, sequence: UInt32, from: String, to: String, payload: Data, flags: UInt8 = 0) {
            self.type = type
            self.sequence = sequence
            self.from = from
            self.to = to
            self.payload = payload
            self.flags = flags
        }
    }

    public enum PulseError: Error {
        case invalidFrame, invalidMagic, unsupportedVersion, invalidType, invalidFlags
        case invalidIdentifier, payloadTooLarge, lengthMismatch, invalidUTF8
    }

    public static func encode(_ frame: Frame) throws -> Data {
        guard (typeData...typePong).contains(frame.type) else { throw PulseError.invalidType }
        guard frame.flags == 0 else { throw PulseError.invalidFlags }
        let from = Data(frame.from.utf8), to = Data(frame.to.utf8)
        guard !from.isEmpty, from.count <= maxIDBytes, !to.isEmpty, to.count <= maxIDBytes else { throw PulseError.invalidIdentifier }
        guard frame.payload.count <= maxPayloadBytes else { throw PulseError.payloadTooLarge }
        var out = Data()
        out.append(magic)
        out.append(version)
        out.append(frame.type)
        out.append(frame.flags)
        out.append(0)
        appendUInt32(frame.sequence, to: &out)
        out.append(UInt8(from.count))
        out.append(UInt8(to.count))
        appendUInt32(UInt32(frame.payload.count), to: &out)
        out.append(from)
        out.append(to)
        out.append(frame.payload)
        return out
    }

    public static func decode(_ data: Data) throws -> Frame {
        guard data.count >= headerBytes else { throw PulseError.invalidFrame }
        guard data.prefix(4) == magic else { throw PulseError.invalidMagic }
        guard data[4] == version else { throw PulseError.unsupportedVersion }
        let type = data[5], flags = data[6]
        guard (typeData...typePong).contains(type) else { throw PulseError.invalidType }
        guard flags == 0, data[7] == 0 else { throw PulseError.invalidFlags }
        let sequence = readUInt32(data, at: 8)
        let fromLength = Int(data[12]), toLength = Int(data[13])
        let payloadLength = Int(readUInt32(data, at: 14))
        guard (1...maxIDBytes).contains(fromLength), (1...maxIDBytes).contains(toLength) else { throw PulseError.invalidIdentifier }
        guard payloadLength <= maxPayloadBytes else { throw PulseError.payloadTooLarge }
        guard data.count == headerBytes + fromLength + toLength + payloadLength else { throw PulseError.lengthMismatch }
        let fromStart = headerBytes, toStart = fromStart + fromLength, payloadStart = toStart + toLength
        guard let from = String(data: data[fromStart..<toStart], encoding: .utf8),
              let to = String(data: data[toStart..<payloadStart], encoding: .utf8) else { throw PulseError.invalidUTF8 }
        return Frame(type: type, sequence: sequence, from: from, to: to, payload: data[payloadStart..<data.count], flags: flags)
    }

    private static func appendUInt32(_ value: UInt32, to data: inout Data) {
        data.append(UInt8((value >> 24) & 0xff))
        data.append(UInt8((value >> 16) & 0xff))
        data.append(UInt8((value >> 8) & 0xff))
        data.append(UInt8(value & 0xff))
    }

    private static func readUInt32(_ data: Data, at offset: Int) -> UInt32 {
        (UInt32(data[offset]) << 24) | (UInt32(data[offset + 1]) << 16) |
        (UInt32(data[offset + 2]) << 8) | UInt32(data[offset + 3])
    }
}

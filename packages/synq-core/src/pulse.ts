/** Synq Pulse v1 binary frame codec. This layer frames bytes; encrypt payloads before sending. */
export const PULSE_VERSION = 1;
export const PULSE_MAX_ID_BYTES = 64;
export const PULSE_MAX_PAYLOAD_BYTES = 1024 * 1024;
export const PULSE_HEADER_BYTES = 18;

export enum PulseType {
  DATA = 1,
  ACK = 2,
  PING = 3,
  PONG = 4,
}

export type PulseFrame = {
  version: 1;
  type: PulseType;
  flags: number;
  sequence: number;
  from: string;
  to: string;
  payload: Uint8Array;
};

const MAGIC = [0x53, 0x50, 0x55, 0x4c] as const;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function validate(frame: PulseFrame): { from: Uint8Array; to: Uint8Array } {
  if (frame.version !== PULSE_VERSION) throw new Error('Unsupported Pulse version');
  if (![PulseType.DATA, PulseType.ACK, PulseType.PING, PulseType.PONG].includes(frame.type)) throw new Error('Unknown Pulse frame type');
  if (!Number.isInteger(frame.flags) || frame.flags !== 0) throw new Error('Unsupported Pulse flags');
  if (!Number.isInteger(frame.sequence) || frame.sequence < 0 || frame.sequence > 0xffffffff) throw new Error('Invalid Pulse sequence');
  const from = encoder.encode(frame.from), to = encoder.encode(frame.to);
  if (!from.length || from.length > PULSE_MAX_ID_BYTES || !to.length || to.length > PULSE_MAX_ID_BYTES) throw new Error('Pulse peer IDs must be 1..64 UTF-8 bytes');
  if (!(frame.payload instanceof Uint8Array) || frame.payload.length > PULSE_MAX_PAYLOAD_BYTES) throw new Error('Invalid or oversized Pulse payload');
  return { from, to };
}

/** Encodes SPUL v1: magic, version, type, flags, reserved, sequence, ID lengths, payload length, IDs, payload. */
export function encodePulseFrame(frame: PulseFrame): Uint8Array {
  const { from, to } = validate(frame);
  const out = new Uint8Array(PULSE_HEADER_BYTES + from.length + to.length + frame.payload.length);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  out[4] = PULSE_VERSION;
  out[5] = frame.type;
  out[6] = frame.flags;
  out[7] = 0;
  view.setUint32(8, frame.sequence, false);
  out[12] = from.length;
  out[13] = to.length;
  view.setUint32(14, frame.payload.length, false);
  let offset = PULSE_HEADER_BYTES;
  out.set(from, offset); offset += from.length;
  out.set(to, offset); offset += to.length;
  out.set(frame.payload, offset);
  return out;
}

/** Strictly decodes one complete Pulse frame; rejects trailing bytes and malformed UTF-8. */
export function decodePulseFrame(bytes: Uint8Array): PulseFrame {
  if (!(bytes instanceof Uint8Array) || bytes.length < PULSE_HEADER_BYTES) throw new Error('Truncated Pulse frame');
  if (MAGIC.some((value, index) => bytes[index] !== value)) throw new Error('Invalid Pulse magic');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[4] !== PULSE_VERSION) throw new Error('Unsupported Pulse version');
  const type = bytes[5] as PulseType, flags = bytes[6];
  if (![PulseType.DATA, PulseType.ACK, PulseType.PING, PulseType.PONG].includes(type)) throw new Error('Unknown Pulse frame type');
  if (flags !== 0 || bytes[7] !== 0) throw new Error('Unsupported Pulse flags or reserved bits');
  const sequence = view.getUint32(8, false), fromLength = bytes[12], toLength = bytes[13], payloadLength = view.getUint32(14, false);
  if (!fromLength || fromLength > PULSE_MAX_ID_BYTES || !toLength || toLength > PULSE_MAX_ID_BYTES) throw new Error('Invalid Pulse peer ID lengths');
  if (payloadLength > PULSE_MAX_PAYLOAD_BYTES) throw new Error('Pulse payload exceeds 1 MiB');
  const expected = PULSE_HEADER_BYTES + fromLength + toLength + payloadLength;
  if (bytes.length !== expected) throw new Error('Pulse frame length mismatch');
  const fromStart = PULSE_HEADER_BYTES, toStart = fromStart + fromLength, payloadStart = toStart + toLength;
  return {
    version: 1, type, flags, sequence,
    from: decoder.decode(bytes.subarray(fromStart, toStart)),
    to: decoder.decode(bytes.subarray(toStart, payloadStart)),
    payload: bytes.slice(payloadStart),
  };
}

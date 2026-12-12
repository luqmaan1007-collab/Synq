import test from 'node:test';
import assert from 'node:assert/strict';
import { PulseType, encodePulseFrame, decodePulseFrame } from '../packages/synq-core/dist/pulse.js';

test('Pulse v1 encodes and decodes the shared binary frame format', () => {
  const original = { version: 1, type: PulseType.DATA, flags: 0, sequence: 0xfedcba98, from: 'synq:alice', to: 'synq:bob', payload: new TextEncoder().encode('hello pulse') };
  const encoded = encodePulseFrame(original);
  assert.deepEqual(decodePulseFrame(encoded), original);
  assert.equal(new TextDecoder().decode(encoded.subarray(0, 4)), 'SPUL');
});

test('Pulse v1 accepts empty control payloads and maximum sequence values', () => {
  const frame = { version: 1, type: PulseType.PING, flags: 0, sequence: 0xffffffff, from: 'a', to: 'b', payload: new Uint8Array() };
  assert.deepEqual(decodePulseFrame(encodePulseFrame(frame)), frame);
});

test('Pulse v1 rejects truncated, altered and trailing data', () => {
  const encoded = encodePulseFrame({ version: 1, type: PulseType.ACK, flags: 0, sequence: 1, from: 'a', to: 'b', payload: new Uint8Array([1]) });
  assert.throws(() => decodePulseFrame(encoded.subarray(0, 10)), /Truncated/);
  const badMagic = encoded.slice(); badMagic[0] = 0;
  assert.throws(() => decodePulseFrame(badMagic), /magic/);
  assert.throws(() => decodePulseFrame(new Uint8Array([...encoded, 0])), /length mismatch/);
});

test('Pulse v1 rejects invalid IDs, types, flags and oversized payloads', () => {
  assert.throws(() => encodePulseFrame({ version: 1, type: 99, flags: 0, sequence: 0, from: 'a', to: 'b', payload: new Uint8Array() }), /type/);
  assert.throws(() => encodePulseFrame({ version: 1, type: PulseType.DATA, flags: 1, sequence: 0, from: 'a', to: 'b', payload: new Uint8Array() }), /flags/);
  assert.throws(() => encodePulseFrame({ version: 1, type: PulseType.DATA, flags: 0, sequence: 0, from: '', to: 'b', payload: new Uint8Array() }), /IDs/);
  assert.throws(() => encodePulseFrame({ version: 1, type: PulseType.DATA, flags: 0, sequence: 0, from: 'a', to: 'b', payload: new Uint8Array(1024 * 1024 + 1) }), /oversized/);
});

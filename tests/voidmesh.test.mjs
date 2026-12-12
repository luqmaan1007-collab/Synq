import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOIDMESH_MAX_PAYLOAD,
  encodeVoidMeshFrame,
  decodeVoidMeshFrame
} from '../packages/synq-core/dist/voidmesh.js';

test('VoidMesh round-trips a frame at the 2 MiB payload limit', () => {
  const payload = new Uint8Array(VOIDMESH_MAX_PAYLOAD);
  payload[0] = 0x11;
  payload[payload.length - 1] = 0x7f;
  const encoded = encodeVoidMeshFrame({
    version: 1,
    type: 'message',
    sequence: 42,
    sender: 'device-a',
    recipient: 'device-b',
    payload
  });
  const decoded = decodeVoidMeshFrame(encoded);
  assert.equal(decoded.payload.length, 2 * 1024 * 1024);
  assert.equal(decoded.sequence, 42);
  assert.equal(decoded.sender, 'device-a');
  assert.equal(decoded.recipient, 'device-b');
  assert.equal(decoded.payload[0], 0x11);
  assert.equal(decoded.payload[decoded.payload.length - 1], 0x7f);
});

test('VoidMesh rejects payloads larger than 2 MiB', () => {
  assert.throws(() => encodeVoidMeshFrame({
    version: 1,
    type: 'message',
    sequence: 1,
    sender: 'device-a',
    recipient: 'device-b',
    payload: new Uint8Array(VOIDMESH_MAX_PAYLOAD + 1)
  }), /2 MiB/);
});

test('VoidMesh rejects truncated and mismatched frames', () => {
  assert.throws(() => decodeVoidMeshFrame(new Uint8Array(19)), /Truncated/);
  const frame = encodeVoidMeshFrame({
    version: 1, type: 'ack', sequence: 1,
    sender: 'a', recipient: 'b', payload: new Uint8Array(0)
  });
  frame[17] = 1;
  assert.throws(() => decodeVoidMeshFrame(frame), /length mismatch/);
});

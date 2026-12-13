import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createIdentity,
  createSynqAuthChallenge,
  createSynqAuthProof,
  verifySynqAuthProof,
  getSynqAccountId,
  BeaconMesh,
  verifyBeaconRecord
} from '../packages/synq-core/dist/index.js';

class MemoryDirectory {
  records = new Map();
  async publish(token, record) {
    const list = this.records.get(token) ?? [];
    list.push(structuredClone(record));
    this.records.set(token, list);
  }
  async resolve(token) { return structuredClone(this.records.get(token) ?? []); }
}

test('Synq identity sign-in proof is audience-bound and key-bound', async () => {
  const identity = await createIdentity();
  const challenge = createSynqAuthChallenge('synq-app://signin');
  const proof = await createSynqAuthProof(identity, challenge);
  assert.equal(await verifySynqAuthProof(proof, { audience: 'synq-app://signin' }), true);
  assert.equal(await verifySynqAuthProof(proof, { audience: 'synq-other://signin' }), false);
  assert.equal(await verifySynqAuthProof({ ...proof, deviceId: 'synq:forged' }, { audience: 'synq-app://signin' }), false);
  assert.equal(proof.accountId, await getSynqAccountId(identity.signingPublicKey));
});

test('BeaconMesh publishes signed expiring records and pins contact identity', async () => {
  const identity = await createIdentity();
  const directory = new MemoryDirectory();
  const mesh = new BeaconMesh(identity, directory);
  const token = await BeaconMesh.emailLookupToken('contact@example.com');
  const record = await mesh.publish([token], [], ['ipv6-tcp', 'socm']);
  const trusted = new Map([[identity.deviceId, identity.signingPublicKey]]);
  const found = await mesh.lookup(token, trusted);
  assert.equal(found.length, 1);
  assert.equal(found[0].record.deviceId, identity.deviceId);
  assert.equal(found[0].verification.signatureValid, true);
  assert.equal(found[0].verification.identityTrusted, true);
  const untrusted = await verifyBeaconRecord(record);
  assert.equal(untrusted.signatureValid, true);
  assert.equal(untrusted.identityTrusted, false);
});

test('BeaconMesh rejects a record whose signed fields or device binding are changed', async () => {
  const identity = await createIdentity();
  const mesh = new BeaconMesh(identity, new MemoryDirectory());
  const record = await mesh.publish(['abcdefghijklmnopqrstuvwx12345678'], [], ['socm']);
  const changedSequence = { ...record, sequence: record.sequence + 1 };
  assert.equal((await verifyBeaconRecord(changedSequence)).signatureValid, false);
  const changedDevice = { ...record, deviceId: 'synq:forged' };
  assert.equal((await verifyBeaconRecord(changedDevice)).signatureValid, false);
});

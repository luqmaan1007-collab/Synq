import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSynqMediaFragmentHeader, decodeSynqMediaFragmentHeader } from '../packages/synq-web/dist/media.js';

test('SNM1 fragment header matches native Android/iOS field layout', () => {
  const h = encodeSynqMediaFragmentHeader(2, 0x01020304, 1, 3, 0x10203040, true);
  assert.equal(h.length, 18);
  assert.equal(Buffer.from(h).toString('hex'), '534e4d310201010203040001000310203040');
  assert.deepEqual(decodeSynqMediaFragmentHeader(h), {
    stream: 2, frame: 0x01020304, part: 1, parts: 3, timestamp: 0x10203040, keyFrame: true,
  });
});

test('SNM1 rejects wrong magic, unsupported stream and invalid flags', () => {
  const h = encodeSynqMediaFragmentHeader(1, 1, 0, 1, 20, false);
  const wrongMagic = h.slice(); wrongMagic[0] = 0;
  const wrongStream = h.slice(); wrongStream[4] = 9;
  const wrongFlags = h.slice(); wrongFlags[5] = 2;
  assert.throws(() => decodeSynqMediaFragmentHeader(wrongMagic));
  assert.throws(() => decodeSynqMediaFragmentHeader(wrongStream));
  assert.throws(() => decodeSynqMediaFragmentHeader(wrongFlags));
});

test('SNM1 media fragmentation keeps encrypted media fragments within 1100 bytes', async () => {
  const { splitSynqMediaUnit } = await import('../packages/synq-web/dist/media.js');
  const source = Uint8Array.from({ length: 2500 }, (_, i) => i & 255);
  const fragments = splitSynqMediaUnit(source, 1, 99, 123456, false);
  assert.equal(fragments.length, 3);
  assert.ok(fragments.every(x => x.length <= 1072)); // 18-byte header + 1054 media bytes
  const restored = fragments.map(x => x.slice(18)).reduce((a, b) => { const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; }, new Uint8Array());
  assert.deepEqual(restored, source);
});

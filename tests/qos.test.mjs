import test from 'node:test';
import assert from 'node:assert/strict';
import { SynqAdaptiveJitterBuffer, SynqAdaptiveBitrate, SynqRetransmitCache } from '../packages/synq-web/dist/qos.js';

test('adaptive jitter buffer reorders startup packets and waits for playout delay', () => {
  const losses=[]; const b=new SynqAdaptiveJitterBuffer('audio', n=>losses.push(n));
  b.push(2, 20, 'second', 100); b.push(1, 0, 'first', 105);
  assert.equal(b.pop(130), undefined);
  assert.equal(b.pop(180), 'first');
  assert.equal(b.pop(181), 'second');
  assert.deepEqual(losses, []);
});

test('jitter buffer detects a missing sequence after its bounded wait', () => {
  const losses=[]; const b=new SynqAdaptiveJitterBuffer('video', n=>losses.push(n));
  b.push(10, 0, 'a', 100); assert.equal(b.pop(250), 'a');
  b.push(12, 80, 'c', 180); assert.equal(b.pop(260), 'c');
  assert.deepEqual(losses,[1]);
});

test('adaptive bitrate backs off under loss and recovers cautiously', () => {
  const c=new SynqAdaptiveBitrate();
  const bad=c.update({lossRate:.2,rttMs:500,sendQueueMs:300}, 2000);
  assert.ok(bad.videoBitrate < 700000); assert.equal(bad.requestKeyFrame,true);
  const good=c.update({lossRate:0,rttMs:20,sendQueueMs:0}, 4000);
  assert.ok(good.videoBitrate >= bad.videoBitrate);
});

test('retransmit cache stores only bounded short-lived copies', () => {
  const c=new SynqRetransmitCache(2,100); const p=Uint8Array.of(1,2,3);
  c.remember(1,p,1000); p[0]=9; assert.deepEqual([...c.get(1,1050)],[1,2,3]);
  c.remember(2,Uint8Array.of(4),1000); c.remember(3,Uint8Array.of(5),1000);
  assert.equal(c.get(1,1050),undefined); assert.deepEqual([...c.get(3,1050)],[5]);
});

/** Synq QOS/1: bounded adaptive playout and congestion control shared by all transports. */
export type SynqMediaKind = 'audio' | 'video';
export interface SynqQosSample { rttMs: number; lossRate: number; sendQueueMs: number; }
export interface SynqQosDecision { targetBitrate: number; audioBitrate: number; videoBitrate: number; frameRate: number; width: number; height: number; requestKeyFrame: boolean; }

/** RFC3550-style inter-arrival jitter estimator with a bounded target delay. */
export class SynqAdaptiveJitterBuffer<T> {
  private items = new Map<number, { timestamp: number; arrival: number; value: T }>();
  private lastTransit?: number; private jitter = 0; private target = 60; private lastSeq?: number;
  private expected?: number; private lastPopAt = 0;
  constructor(private readonly kind: SynqMediaKind, private readonly onLoss: (missing: number, firstSequence: number) => void = () => {}, private readonly maxItems = 128) {}
  get targetDelayMs() { return this.target; }
  get estimatedJitterMs() { return this.jitter; }
  push(sequence: number, mediaTimestampMs: number, value: T, arrivalMs = performance.now()): boolean {
    sequence >>>= 0;
    if (this.items.has(sequence)) return false;
    const transit = arrivalMs - mediaTimestampMs;
    if (this.lastTransit !== undefined) { const d = Math.abs(transit - this.lastTransit); this.jitter += (d - this.jitter) / 16; }
    this.lastTransit = transit; this.lastSeq = sequence;
    this.target = Math.max(this.kind === 'audio' ? 40 : 70, Math.min(this.kind === 'audio' ? 180 : 260, 30 + this.jitter * 4));
    if (this.items.size >= this.maxItems) {
      const oldest = [...this.items.keys()][0]; this.items.delete(oldest);
    }
    this.items.set(sequence, { timestamp: mediaTimestampMs, arrival: arrivalMs, value });
    return true;
  }
  /** Returns the next due unit. Call repeatedly from a 5–10 ms playout tick. */
  pop(nowMs = performance.now()): T | undefined {
    if (this.expected === undefined || this.lastPopAt === 0) { const first = [...this.items.keys()].sort((a,b) => ((a-b)|0))[0]; if (first === undefined) return; this.expected = first; }
    const item = this.items.get(this.expected);
    if (item) {
      if (nowMs - item.arrival < this.target) return;
      this.items.delete(this.expected); this.expected = (this.expected + 1) >>> 0; this.lastPopAt = nowMs; return item.value;
    }
    const next = [...this.items.keys()].sort((a,b) => ((a - b) | 0))[0];
    if (next === undefined) return;
    const waiting = Math.min(...[...this.items.values()].map(x => x.arrival));
    if (nowMs - waiting < this.target) return;
    const missing = (next - this.expected) >>> 0;
    if (missing > 0 && missing < 64) this.onLoss(missing, this.expected);
    this.expected = next;
    return this.pop(nowMs);
  }
  reset() { this.items.clear(); this.lastTransit = undefined; this.jitter = 0; this.expected = this.lastSeq = undefined; this.target = this.kind === 'audio' ? 60 : 90; }
}

/** Conservative AIMD-style encoder adaptation. It never raises bitrate on a congested path. */
export class SynqAdaptiveBitrate {
  private loss = 0; private rtt = 0; private queue = 0; private lastChange = 0; private current = 700_000;
  constructor(private readonly minVideo = 120_000, private readonly maxVideo = 1_800_000) {}
  update(sample: SynqQosSample, now = Date.now()): SynqQosDecision {
    const clamp = (x:number,a:number,b:number) => Math.max(a,Math.min(b,x));
    this.loss += (clamp(sample.lossRate,0,1) - this.loss) * .25;
    this.rtt += (clamp(sample.rttMs,0,5000) - this.rtt) * .2;
    this.queue += (clamp(sample.sendQueueMs,0,5000) - this.queue) * .25;
    const congested = this.loss > .04 || this.rtt > 350 || this.queue > 180;
    const healthy = this.loss < .01 && this.rtt < 180 && this.queue < 60;
    if (now - this.lastChange > 1500) {
      if (congested) { this.current = Math.max(this.minVideo, Math.floor(this.current * .72)); this.lastChange = now; }
      else if (healthy) { this.current = Math.min(this.maxVideo, this.current + 45_000); this.lastChange = now; }
    }
    const low = this.current < 300_000;
    return { targetBitrate: this.current + 24_000, audioBitrate: this.loss > .08 ? 16_000 : 24_000, videoBitrate: this.current,
      frameRate: low ? 12 : this.current < 550_000 ? 18 : 24, width: low ? 320 : this.current < 550_000 ? 480 : 1280,
      height: low ? 180 : this.current < 550_000 ? 270 : 720, requestKeyFrame: congested };
  }
  get bitrate() { return this.current; }
}

export interface SynqDeviceCapabilities { opus: boolean; h264Encode: boolean; h264Decode: boolean; camera: boolean; microphone: boolean; maxWidth: number; maxHeight: number; }
export async function detectSynqWebCapabilities(): Promise<SynqDeviceCapabilities> {
  const g = globalThis as any; let opus = false, h264Encode = false, h264Decode = false;
  try { opus = !!(g.AudioEncoder && g.AudioDecoder && (await g.AudioEncoder.isConfigSupported({codec:'opus',sampleRate:48000,numberOfChannels:1})).supported && (await g.AudioDecoder.isConfigSupported({codec:'opus',sampleRate:48000,numberOfChannels:1})).supported); } catch {}
  try { h264Encode = !!g.VideoEncoder && (await g.VideoEncoder.isConfigSupported({codec:'avc1.42001E',width:640,height:360,bitrate:400000,framerate:24,avc:{format:'annexb'}})).supported; } catch {}
  try { h264Decode = !!g.VideoDecoder && (await g.VideoDecoder.isConfigSupported({codec:'avc1.42001E',codedWidth:640,codedHeight:360})).supported; } catch {}
  return { opus, h264Encode, h264Decode, camera: !!navigator.mediaDevices?.getUserMedia, microphone: !!navigator.mediaDevices?.getUserMedia, maxWidth: h264Encode && h264Decode ? 1280 : 0, maxHeight: h264Encode && h264Decode ? 720 : 0 };
}

/** Bounded short-lived cache for selective NACK recovery. Cache authenticated ciphertext only. */
export class SynqRetransmitCache {
  private packets = new Map<number, { data: Uint8Array; at: number }>();
  constructor(private readonly capacity = 256, private readonly maxAgeMs = 1500) {}
  remember(sequence: number, authenticatedCiphertext: Uint8Array, now = Date.now()) {
    this.packets.set(sequence >>> 0, { data: authenticatedCiphertext.slice(), at: now });
    this.expire(now);
    while (this.packets.size > this.capacity) this.packets.delete(this.packets.keys().next().value!);
  }
  get(sequence: number, now = Date.now()): Uint8Array | undefined { this.expire(now); return this.packets.get(sequence >>> 0)?.data.slice(); }
  private expire(now: number) { for (const [seq, item] of this.packets) if (now - item.at > this.maxAgeMs) this.packets.delete(seq); }
  clear() { this.packets.clear(); }
}

/** RFC3550-style inter-arrival jitter estimator with a bounded target delay. */
export class SynqAdaptiveJitterBuffer {
    kind;
    onLoss;
    maxItems;
    items = new Map();
    lastTransit;
    jitter = 0;
    target = 60;
    lastSeq;
    expected;
    lastPopAt = 0;
    constructor(kind, onLoss = () => { }, maxItems = 128) {
        this.kind = kind;
        this.onLoss = onLoss;
        this.maxItems = maxItems;
    }
    get targetDelayMs() { return this.target; }
    get estimatedJitterMs() { return this.jitter; }
    push(sequence, mediaTimestampMs, value, arrivalMs = performance.now()) {
        sequence >>>= 0;
        if (this.items.has(sequence))
            return false;
        const transit = arrivalMs - mediaTimestampMs;
        if (this.lastTransit !== undefined) {
            const d = Math.abs(transit - this.lastTransit);
            this.jitter += (d - this.jitter) / 16;
        }
        this.lastTransit = transit;
        this.lastSeq = sequence;
        this.target = Math.max(this.kind === 'audio' ? 40 : 70, Math.min(this.kind === 'audio' ? 180 : 260, 30 + this.jitter * 4));
        if (this.items.size >= this.maxItems) {
            const oldest = [...this.items.keys()][0];
            this.items.delete(oldest);
        }
        this.items.set(sequence, { timestamp: mediaTimestampMs, arrival: arrivalMs, value });
        return true;
    }
    /** Returns the next due unit. Call repeatedly from a 5–10 ms playout tick. */
    pop(nowMs = performance.now()) {
        if (this.expected === undefined || this.lastPopAt === 0) {
            const first = [...this.items.keys()].sort((a, b) => ((a - b) | 0))[0];
            if (first === undefined)
                return;
            this.expected = first;
        }
        const item = this.items.get(this.expected);
        if (item) {
            if (nowMs - item.arrival < this.target)
                return;
            this.items.delete(this.expected);
            this.expected = (this.expected + 1) >>> 0;
            this.lastPopAt = nowMs;
            return item.value;
        }
        const next = [...this.items.keys()].sort((a, b) => ((a - b) | 0))[0];
        if (next === undefined)
            return;
        const waiting = Math.min(...[...this.items.values()].map(x => x.arrival));
        if (nowMs - waiting < this.target)
            return;
        const missing = (next - this.expected) >>> 0;
        if (missing > 0 && missing < 64)
            this.onLoss(missing, this.expected);
        this.expected = next;
        return this.pop(nowMs);
    }
    reset() { this.items.clear(); this.lastTransit = undefined; this.jitter = 0; this.expected = this.lastSeq = undefined; this.target = this.kind === 'audio' ? 60 : 90; }
}
/** Conservative AIMD-style encoder adaptation. It never raises bitrate on a congested path. */
export class SynqAdaptiveBitrate {
    minVideo;
    maxVideo;
    loss = 0;
    rtt = 0;
    queue = 0;
    lastChange = 0;
    current = 700_000;
    constructor(minVideo = 120_000, maxVideo = 1_800_000) {
        this.minVideo = minVideo;
        this.maxVideo = maxVideo;
    }
    update(sample, now = Date.now()) {
        const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
        this.loss += (clamp(sample.lossRate, 0, 1) - this.loss) * .25;
        this.rtt += (clamp(sample.rttMs, 0, 5000) - this.rtt) * .2;
        this.queue += (clamp(sample.sendQueueMs, 0, 5000) - this.queue) * .25;
        const congested = this.loss > .04 || this.rtt > 350 || this.queue > 180;
        const healthy = this.loss < .01 && this.rtt < 180 && this.queue < 60;
        if (now - this.lastChange > 1500) {
            if (congested) {
                this.current = Math.max(this.minVideo, Math.floor(this.current * .72));
                this.lastChange = now;
            }
            else if (healthy) {
                this.current = Math.min(this.maxVideo, this.current + 45_000);
                this.lastChange = now;
            }
        }
        const low = this.current < 300_000;
        return { targetBitrate: this.current + 24_000, audioBitrate: this.loss > .08 ? 16_000 : 24_000, videoBitrate: this.current,
            frameRate: low ? 12 : this.current < 550_000 ? 18 : 24, width: low ? 320 : this.current < 550_000 ? 480 : 1280,
            height: low ? 180 : this.current < 550_000 ? 270 : 720, requestKeyFrame: congested };
    }
    get bitrate() { return this.current; }
}
export async function detectSynqWebCapabilities() {
    const g = globalThis;
    let opus = false, h264Encode = false, h264Decode = false;
    try {
        opus = !!(g.AudioEncoder && g.AudioDecoder && (await g.AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 })).supported && (await g.AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 })).supported);
    }
    catch { }
    try {
        h264Encode = !!g.VideoEncoder && (await g.VideoEncoder.isConfigSupported({ codec: 'avc1.42001E', width: 640, height: 360, bitrate: 400000, framerate: 24, avc: { format: 'annexb' } })).supported;
    }
    catch { }
    try {
        h264Decode = !!g.VideoDecoder && (await g.VideoDecoder.isConfigSupported({ codec: 'avc1.42001E', codedWidth: 640, codedHeight: 360 })).supported;
    }
    catch { }
    return { opus, h264Encode, h264Decode, camera: !!navigator.mediaDevices?.getUserMedia, microphone: !!navigator.mediaDevices?.getUserMedia, maxWidth: h264Encode && h264Decode ? 1280 : 0, maxHeight: h264Encode && h264Decode ? 720 : 0 };
}
/** Bounded short-lived cache for selective NACK recovery. Cache authenticated ciphertext only. */
export class SynqRetransmitCache {
    capacity;
    maxAgeMs;
    packets = new Map();
    constructor(capacity = 256, maxAgeMs = 1500) {
        this.capacity = capacity;
        this.maxAgeMs = maxAgeMs;
    }
    remember(sequence, authenticatedCiphertext, now = Date.now()) {
        this.packets.set(sequence >>> 0, { data: authenticatedCiphertext.slice(), at: now });
        this.expire(now);
        while (this.packets.size > this.capacity)
            this.packets.delete(this.packets.keys().next().value);
    }
    get(sequence, now = Date.now()) { this.expire(now); return this.packets.get(sequence >>> 0)?.data.slice(); }
    expire(now) { for (const [seq, item] of this.packets)
        if (now - item.at > this.maxAgeMs)
            this.packets.delete(seq); }
    clear() { this.packets.clear(); }
}

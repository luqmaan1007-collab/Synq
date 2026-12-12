import { SynqAdaptiveJitterBuffer, SynqAdaptiveBitrate } from './qos.js';

/** Synq encrypted real-time media primitives.
 * Wire payloads are SGN-encrypted before peer media transport. WebCodecs support is feature-detected.
 */
export type MediaSend = (encrypted: Uint8Array, metadata?: { stream: number; frameId: number }) => Promise<void>;
export type MediaEncrypt = (plain: Uint8Array) => Promise<Uint8Array>;
export type MediaDecrypt = (cipher: Uint8Array) => Promise<Uint8Array>;

const MAX_MEDIA_FRAGMENT_PLAINTEXT = 1054;
const MEDIA_MAGIC = [0x53, 0x4e, 0x4d, 0x31]; // SNM1; shared with Android/iOS
const AUDIO_STREAM = 1;
const VIDEO_STREAM = 2;

export function encodeSynqMediaFragmentHeader(stream: number, frame: number, part: number, parts: number, timestamp: number, keyFrame: boolean): Uint8Array {
  const out = new Uint8Array(18); out.set(MEDIA_MAGIC, 0); out[4] = stream; out[5] = keyFrame ? 1 : 0;
  const v = new DataView(out.buffer); v.setUint32(6, frame >>> 0); v.setUint16(10, part); v.setUint16(12, parts); v.setUint32(14, timestamp >>> 0);
  return out;
}
export function decodeSynqMediaFragmentHeader(b: Uint8Array) {
  if (b.length < 18 || MEDIA_MAGIC.some((x, i) => b[i] !== x) || (b[4] !== AUDIO_STREAM && b[4] !== VIDEO_STREAM) || b[5] > 1) throw new Error('Invalid media fragment');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { stream: b[4], frame: v.getUint32(6), part: v.getUint16(10), parts: v.getUint16(12), timestamp: v.getUint32(14), keyFrame: b[5] === 1 };
}

class FragmentAssembler {
  private frames = new Map<number, { parts: number; timestamp: number; keyFrame: boolean; chunks: Map<number, Uint8Array>; created: number }>();
  add(packet: Uint8Array, stream: number): { bytes: Uint8Array; timestamp: number; keyFrame: boolean; frame: number } | undefined {
    if (packet.length < 18) return;
    const h = decodeSynqMediaFragmentHeader(packet); if (h.stream !== stream) return; if (!h.parts || h.parts > 4096 || h.part >= h.parts) return;
    const now = Date.now();
    for (const [k, v] of this.frames) if (now - v.created > 3000) this.frames.delete(k);
    let f = this.frames.get(h.frame);
    if (!f) { if (this.frames.size >= 64) this.frames.delete(this.frames.keys().next().value!); f = { parts: h.parts, timestamp: h.timestamp, keyFrame: h.keyFrame, chunks: new Map(), created: now }; this.frames.set(h.frame, f); }
    if (f.parts !== h.parts || f.timestamp !== h.timestamp || f.keyFrame !== h.keyFrame) { this.frames.delete(h.frame); return; }
    f.chunks.set(h.part, packet.slice(18));
    if (f.chunks.size !== f.parts) return;
    const total = [...f.chunks.values()].reduce((n, x) => n + x.length, 0), bytes = new Uint8Array(total); let offset = 0;
    for (let i = 0; i < f.parts; i++) { const c = f.chunks.get(i); if (!c) return; bytes.set(c, offset); offset += c.length; }
    this.frames.delete(h.frame); return { bytes, timestamp: h.timestamp, keyFrame: h.keyFrame, frame: h.frame };
  }
}

export function splitSynqMediaUnit(data: Uint8Array, stream: number, frameId: number, timestamp: number, keyFrame = true): Uint8Array[] {
  const parts = Math.ceil(data.length / MAX_MEDIA_FRAGMENT_PLAINTEXT);
  if (!parts || parts > 2048 || (stream !== AUDIO_STREAM && stream !== VIDEO_STREAM)) throw new Error('Encoded media frame is too large or stream is invalid');
  const out: Uint8Array[] = [];
  for (let i = 0; i < parts; i++) {
    const body = data.subarray(i * MAX_MEDIA_FRAGMENT_PLAINTEXT, Math.min(data.length, (i + 1) * MAX_MEDIA_FRAGMENT_PLAINTEXT));
    const plain = new Uint8Array(18 + body.length); plain.set(encodeSynqMediaFragmentHeader(stream, frameId, i, parts, timestamp, keyFrame)); plain.set(body, 18); out.push(plain);
  }
  return out;
}
async function sendFragments(data: Uint8Array, stream: number, frameId: number, timestamp: number, encrypt: MediaEncrypt, send: MediaSend, keyFrame = true) {
  for (const fragment of splitSynqMediaUnit(data, stream, frameId, timestamp, keyFrame)) await send(await encrypt(fragment), { stream, frameId });
}

/** Opus 48 kHz mono/stereo encoder+decoder using browser WebCodecs. */
export class SynqWebOpus {
  private encoder: any; private decoder: any; private context?: AudioContext; private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode; private processor?: ScriptProcessorNode; private nextFrame = 1;
  private assembler = new FragmentAssembler(); private playAt = 0; private closed = false;
  private jitter: SynqAdaptiveJitterBuffer<{ bytes: Uint8Array; timestamp: number }>;  private playoutTimer: number | undefined; private bitrate = new SynqAdaptiveBitrate();
  constructor(private encrypt: MediaEncrypt, private decrypt: MediaDecrypt, private send: MediaSend, private onError: (e: Error) => void = () => {}, onLoss: (missing:number, firstSequence:number) => void = () => {}) { this.jitter = new SynqAdaptiveJitterBuffer('audio', onLoss); }

  async start(): Promise<void> {
    const g = globalThis as any;
    if (!g.AudioEncoder || !g.AudioDecoder || !g.AudioData) throw new Error('This browser does not support WebCodecs Opus');
    const ac = await g.AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 24000 });
    const dc = await g.AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
    if (!ac.supported || !dc.supported) throw new Error('Opus encode/decode is unavailable on this device');
    this.decoder = new g.AudioDecoder({ output: (d: any) => this.playDecoded(d), error: (e: Error) => this.onError(e) });
    this.playoutTimer = window.setInterval(() => { const unit = this.jitter.pop(); if (unit && this.decoder?.state === 'configured') { try { this.decoder.decode(new g.EncodedAudioChunk({ type: 'key', timestamp: unit.timestamp, data: unit.bytes })); } catch (e) { this.onError(e instanceof Error ? e : new Error(String(e))); } } }, 5);
    this.decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
    this.encoder = new g.AudioEncoder({ output: (chunk: any) => { const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); const id = this.nextFrame++; void sendFragments(b, AUDIO_STREAM, id, Number(chunk.timestamp) >>> 0, this.encrypt, this.send, false).catch(this.onError); }, error: (e: Error) => this.onError(e) });
    this.encoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 24000 });
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone requires HTTPS and permission');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.context = new AudioContext({ sampleRate: 48000 }); await this.context.resume();
    this.source = this.context.createMediaStreamSource(this.stream); this.processor = this.context.createScriptProcessor(960, 1, 1);
    this.processor.onaudioprocess = (ev: AudioProcessingEvent) => {
      if (this.closed || !this.encoder || this.encoder.encodeQueueSize > 8) return;
      const samples = new Float32Array(ev.inputBuffer.getChannelData(0));
      const data = new g.AudioData({ format: 'f32', sampleRate: 48000, numberOfFrames: samples.length, numberOfChannels: 1, timestamp: Math.round(performance.now() * 1000), data: samples });
      try { this.encoder.encode(data); } catch (e) { this.onError(e instanceof Error ? e : new Error(String(e))); } finally { data.close(); }
    };
    this.source.connect(this.processor); this.processor.connect(this.context.destination);
  }

  async receive(encrypted: Uint8Array): Promise<void> {
    const plain = await this.decrypt(encrypted), complete = this.assembler.add(plain, AUDIO_STREAM); if (!complete) return;
    this.jitter.push(complete.frame, complete.timestamp / 1000, { bytes: complete.bytes, timestamp: complete.timestamp });
  }
  private playDecoded(audio: any) {
    try {
      const frames = audio.numberOfFrames, samples = new Float32Array(frames); audio.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
      const ctx = this.context; if (!ctx) return;
      const buffer = ctx.createBuffer(1, frames, audio.sampleRate); buffer.copyToChannel(samples, 0);
      const src = ctx.createBufferSource(); src.buffer = buffer; src.connect(ctx.destination);
      const now = ctx.currentTime; this.playAt = Math.max(this.playAt, now + 0.025); src.start(this.playAt); this.playAt += frames / audio.sampleRate;
    } catch (e) { this.onError(e instanceof Error ? e : new Error(String(e))); } finally { audio.close(); }
  }
  updateNetworkQuality(sample: { rttMs: number; lossRate: number; sendQueueMs: number }) { const d = this.bitrate.update(sample); if (this.encoder && this.encoder.state === 'configured') { try { this.encoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: d.audioBitrate }); } catch {} } return d; }
  async stop() { this.closed = true; if (this.playoutTimer !== undefined) clearInterval(this.playoutTimer); this.jitter.reset(); this.processor?.disconnect(); this.source?.disconnect(); this.stream?.getTracks().forEach(t => t.stop()); this.encoder?.close(); this.decoder?.close(); await this.context?.close(); this.encoder = this.decoder = this.context = this.stream = this.source = this.processor = undefined; }
}

function stripStartCode(nal: Uint8Array): Uint8Array {
  if (nal.length >= 4 && nal[0] === 0 && nal[1] === 0 && nal[2] === 0 && nal[3] === 1) return nal.slice(4);
  if (nal.length >= 3 && nal[0] === 0 && nal[1] === 0 && nal[2] === 1) return nal.slice(3);
  return nal;
}
function splitAnnexB(data: Uint8Array): Uint8Array[] {
  const starts: number[] = [];
  for (let i = 0; i + 3 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) { starts.push(i); i += 2; }
    else if (i + 4 <= data.length && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1) { starts.push(i); i += 3; }
  }
  return starts.map((s, i) => stripStartCode(data.slice(s, starts[i + 1] ?? data.length))).filter(x => x.length > 0);
}
function toAvcc(data: Uint8Array): Uint8Array {
  const nals = splitAnnexB(data); if (!nals.length) return data;
  const total = nals.reduce((n, x) => n + 4 + x.length, 0), out = new Uint8Array(total); let o = 0;
  for (const nal of nals) { new DataView(out.buffer).setUint32(o, nal.length); o += 4; out.set(nal, o); o += nal.length; }
  return out;
}
function makeAvcC(spsIn: Uint8Array, ppsIn: Uint8Array): { description: Uint8Array; codec: string } {
  const sps = stripStartCode(spsIn), pps = stripStartCode(ppsIn);
  if (sps.length < 4 || pps.length < 2) throw new Error('Invalid H.264 parameter sets');
  const out = new Uint8Array(11 + sps.length + pps.length); let o = 0;
  out[o++] = 1; out[o++] = sps[1]; out[o++] = sps[2]; out[o++] = sps[3]; out[o++] = 0xff; out[o++] = 0xe1;
  out[o++] = (sps.length >> 8) & 255; out[o++] = sps.length & 255; out.set(sps, o); o += sps.length;
  out[o++] = 1; out[o++] = (pps.length >> 8) & 255; out[o++] = pps.length & 255; out.set(pps, o);
  const hex = [sps[1], sps[2], sps[3]].map(x => x.toString(16).padStart(2, '0')).join('');
  return { description: out, codec: `avc1.${hex}` };
}
function parseAvcDecoderConfig(data: Uint8Array): { sps: Uint8Array; pps: Uint8Array } | undefined {
  try {
    if (data.length < 7 || data[0] !== 1) return;
    let p = 5; const count = data[p++] & 31; let sps: Uint8Array | undefined;
    for (let i = 0; i < count; i++) { const n = (data[p] << 8) | data[p + 1]; p += 2; if (!n || p + n > data.length) return; sps ??= data.slice(p, p + n); p += n; }
    const ppsCount = data[p++]; let pps: Uint8Array | undefined;
    for (let i = 0; i < ppsCount; i++) { const n = (data[p] << 8) | data[p + 1]; p += 2; if (!n || p + n > data.length) return; pps ??= data.slice(p, p + n); p += n; }
    if (sps && pps) return { sps, pps };
  } catch { return; }
}
function parseSynqH264(data: Uint8Array): { width: number; height: number; sps: Uint8Array; pps: Uint8Array; access: Uint8Array } | undefined {
  if (data.length < 12 || data[0] !== 83 || data[1] !== 78 || data[2] !== 72 || data[3] !== 67) return;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), width = v.getUint16(4), height = v.getUint16(6), sl = v.getUint16(8), pl = v.getUint16(10), p = 12;
  if (width < 160 || height < 120 || !sl || !pl || p + sl + pl >= data.length) return;
  return { width, height, sps: data.slice(p, p + sl), pps: data.slice(p + sl, p + sl + pl), access: data.slice(p + sl + pl) };
}

/** H.264/AVC video sender and receiver. Encoded NAL access units are SGN encrypted and fragmented. */
export class SynqWebH264 {
  private encoder: any; private decoder: any; private stream?: MediaStream; private video?: HTMLVideoElement;
  private assembler = new FragmentAssembler(); private frameId = 1; private configDescription?: Uint8Array; private activeConfig?: string; private encoderCodec = 'avc1.42001E';
  private jitter: SynqAdaptiveJitterBuffer<{ bytes: Uint8Array; timestamp: number; keyFrame: boolean }>; 
  private forceKeyFrame = false; private bitrate = new SynqAdaptiveBitrate();
  constructor(private localPreview: HTMLVideoElement, private remoteCanvas: HTMLCanvasElement,
              private encrypt: MediaEncrypt, private decrypt: MediaDecrypt, private send: MediaSend,
              private onError: (e: Error) => void = () => {}, onLoss: (missing:number, firstSequence:number) => void = () => {}) { this.jitter = new SynqAdaptiveJitterBuffer('video', onLoss); }

  async start(): Promise<void> {
    const g = globalThis as any;
    if (!g.VideoEncoder || !g.VideoDecoder || !g.VideoFrame || !navigator.mediaDevices?.getUserMedia) throw new Error('H.264 WebCodecs video is unavailable');
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } }, audio: false });
    this.localPreview.srcObject = this.stream; await this.localPreview.play();
    const track = this.stream.getVideoTracks()[0], settings = track.getSettings(), width = Math.min(1280, settings.width || 640), height = Math.min(720, settings.height || 360);
    let codec = 'avc1.42001E';
    const candidates = ['avc1.42001E', 'avc1.4D001E']; let supported = false;
    for (const c of candidates) { const result = await g.VideoEncoder.isConfigSupported({ codec: c, width, height, bitrate: 700000, framerate: 24, avc: { format: 'annexb' } }); if (result.supported) { codec = c; supported = true; break; } }
    if (!supported) throw new Error('H.264 encoder is unavailable on this device'); this.encoderCodec = codec;
    const decoderSupport = await g.VideoDecoder.isConfigSupported({ codec, codedWidth: width, codedHeight: height, optimizeForLatency: true });
    if (!decoderSupport.supported) throw new Error('H.264 decoder is unavailable on this device');
    this.decoder = new g.VideoDecoder({ output: (frame: any) => this.draw(frame), error: (e: Error) => this.onError(e) });
    // Decoder is configured when authenticated SPS/PPS arrive inside the first SNHC keyframe envelope.
    this.encoder = new g.VideoEncoder({ output: (chunk: any, meta: any) => {
      const encoded = new Uint8Array(chunk.byteLength); chunk.copyTo(encoded);
      const nals = splitAnnexB(encoded); let sps: Uint8Array | undefined, pps: Uint8Array | undefined;
      for (const nal of nals) { const type = nal[0] & 0x1f; if (type === 7) sps = nal; if (type === 8) pps = nal; }
      if (sps) (this as any).sps = sps; if (pps) (this as any).pps = pps;
      if (meta?.decoderConfig?.description) {
        const parsed = parseAvcDecoderConfig(new Uint8Array(meta.decoderConfig.description));
        if (parsed) { (this as any).sps = parsed.sps; (this as any).pps = parsed.pps; }
      }
      const currentSps = (this as any).sps as Uint8Array | undefined, currentPps = (this as any).pps as Uint8Array | undefined;
      if (!currentSps || !currentPps) { this.onError(new Error('H.264 encoder did not provide SPS/PPS')); return; }
      const access = toAvcc(encoded);
      const envelope = new Uint8Array(12 + currentSps.length + currentPps.length + access.length);
      envelope.set([83, 78, 72, 67]); const view = new DataView(envelope.buffer); view.setUint16(4, width); view.setUint16(6, height); view.setUint16(8, currentSps.length); view.setUint16(10, currentPps.length);
      envelope.set(currentSps, 12); envelope.set(currentPps, 12 + currentSps.length); envelope.set(access, 12 + currentSps.length + currentPps.length);
      const id = this.frameId++; void sendFragments(envelope, VIDEO_STREAM, id, Number(chunk.timestamp) >>> 0, this.encrypt, this.send, chunk.type === 'key').catch(this.onError);
    }, error: (e: Error) => this.onError(e) });
    this.encoder.configure({ codec, width, height, bitrate: 700000, framerate: 24, latencyMode: 'realtime', avc: { format: 'annexb' } });
    const pump = () => {
      if (!this.encoder || this.encoder.encodeQueueSize > 2 || !this.localPreview.videoWidth) return;
      const frame = new g.VideoFrame(this.localPreview, { timestamp: Math.round(performance.now() * 1000) });
      try { this.encoder.encode(frame, { keyFrame: this.forceKeyFrame || this.frameId % 48 === 1 }); this.forceKeyFrame = false; } catch (e) { this.onError(e instanceof Error ? e : new Error(String(e))); } finally { frame.close(); }
    };
    const timer = window.setInterval(pump, 1000 / 24); (this as any).timer = timer;
  }
  async receive(encrypted: Uint8Array): Promise<void> {
    const plain = await this.decrypt(encrypted), complete = this.assembler.add(plain, VIDEO_STREAM); if (!complete) return;
    this.jitter.push(complete.frame, complete.timestamp / 1000, { bytes: complete.bytes, timestamp: complete.timestamp, keyFrame: complete.keyFrame });
    const due = this.jitter.pop(); if (!due) return;
    const config = parseSynqH264(due.bytes); const g = globalThis as any; let access = due.bytes;
    if (config) {
      const c = makeAvcC(config.sps, config.pps);
      const signature = Array.from(config.sps).join(',') + ':' + Array.from(config.pps).join(',');
      if (this.activeConfig !== signature) {
        if (this.decoder.state === 'closed') throw new Error('H.264 decoder is closed');
        this.decoder.configure({ codec: c.codec, codedWidth: config.width, codedHeight: config.height, description: c.description, optimizeForLatency: true, avc: { format: 'avc' } });
        this.activeConfig = signature;
      }
      access = config.access;
    }
    if (!this.decoder.state || this.decoder.state !== 'configured') return;
    this.decoder.decode(new g.EncodedVideoChunk({ type: due.keyFrame ? 'key' : 'delta', timestamp: due.timestamp, data: access }));
  }
  private draw(frame: any) { const ctx = this.remoteCanvas.getContext('2d'); if (ctx) ctx.drawImage(frame, 0, 0, this.remoteCanvas.width, this.remoteCanvas.height); frame.close(); }
  requestKeyFrame() { this.forceKeyFrame = true; }
  updateNetworkQuality(sample: { rttMs: number; lossRate: number; sendQueueMs: number }) { const d = this.bitrate.update(sample); if (this.encoder && this.encoder.state === 'configured') { try { this.encoder.configure({ codec: this.encoderCodec, width: d.width, height: d.height, bitrate: d.videoBitrate, framerate: d.frameRate, latencyMode: 'realtime', avc: { format: 'annexb' } }); } catch {} } if (d.requestKeyFrame) this.forceKeyFrame = true; return d; }
  stop() { this.jitter.reset(); if ((this as any).timer) clearInterval((this as any).timer); this.encoder?.close(); this.decoder?.close(); this.stream?.getTracks().forEach(t => t.stop()); this.localPreview.srcObject = null; this.encoder = this.decoder = this.stream = undefined; }
}


/** Transport-neutral media channel supplied by the host application's peer adapter. */
export type SynqWebMediaVoiceFrame = {
  from: string; to: string; callId: string; sequence: number; payload: Uint8Array;
};
export interface SynqWebMediaVoiceChannel {
  onFrame?: (frame: SynqWebMediaVoiceFrame) => void;
  sendFrame(to: string, callId: string, encryptedPayload: Uint8Array, metadata?: { stream: number; frameId: number }): Promise<void>;
  retransmitMediaFrame(stream: number, frameId: number): Promise<boolean>;
}

/** Complete browser A/V media session over a host-provided peer channel. */
export class SynqWebRealtimeMedia {
  readonly audio: SynqWebOpus;
  readonly video: SynqWebH264;
  private prior?: (frame: SynqWebMediaVoiceFrame) => void;
  constructor(private voice: SynqWebMediaVoiceChannel,
              localVideo: HTMLVideoElement, remoteVideo: HTMLCanvasElement,
              encrypt: MediaEncrypt, decrypt: MediaDecrypt, send: MediaSend,
              private peerId: string, private callId: string, onError: (e: Error) => void = () => {}, onFeedback: (stream:'audio'|'video',firstMissing:number,count:number,action:'nack'|'pli') => void = () => {}) {
    const transport: MediaSend = (encrypted, metadata) => metadata
      ? voice.sendFrame(this.peerId, this.callId, encrypted, metadata)
      : send(encrypted);
    this.audio = new SynqWebOpus(encrypt, decrypt, transport, onError, (count,first) => onFeedback('audio',first,count,'nack'));
    this.video = new SynqWebH264(localVideo, remoteVideo, encrypt, decrypt, transport, onError, (count,first) => onFeedback('video',first,count,'pli'));
    this.prior = voice.onFrame;
    voice.onFrame = frame => { this.prior?.(frame); if (frame.from !== this.peerId || frame.callId !== this.callId) return; void this.audio.receive(frame.payload).catch(() => {}); void this.video.receive(frame.payload).catch(() => {}); };
  }
  async start(): Promise<void> { await this.audio.start(); try { await this.video.start(); } catch (e) { await this.audio.stop(); throw e; } }
  updateNetworkQuality(sample: { rttMs: number; lossRate: number; sendQueueMs: number }) { const audio = this.audio.updateNetworkQuality(sample); const video = this.video.updateNetworkQuality(sample); return { audio, video }; }
  async handleMediaFeedback(packet: { from:string; to:string; kind:string; payload?:any }): Promise<boolean> {
    if (packet.kind !== 'media-feedback' || packet.from !== this.peerId || packet.payload?.callId !== this.callId) return false;
    const stream = packet.payload?.stream === 'audio' ? AUDIO_STREAM : packet.payload?.stream === 'video' ? VIDEO_STREAM : 0;
    const first = Number(packet.payload?.firstMissing); const count = Number(packet.payload?.count); const action = packet.payload?.action;
    if (!stream || !Number.isInteger(first) || !Number.isInteger(count) || count < 1 || count > 64) return false;
    if (action === 'pli' && stream === VIDEO_STREAM) { this.video.requestKeyFrame(); return true; }
    if (action !== 'nack') return false;
    let sent = false; for (let i=0;i<count;i++) sent = await this.voice.retransmitMediaFrame(stream,(first+i)>>>0) || sent;
    return sent;
  }
  async stop(): Promise<void> { await this.audio.stop(); this.video.stop(); }
}

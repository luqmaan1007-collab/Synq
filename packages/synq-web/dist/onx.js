function toWebArrayBuffer(bytes) {
    return Uint8Array.from(bytes).buffer;
}
import { SynqWebRealtimeMedia } from './media.js';
export class SynqWebONX {
    baseUrl;
    deviceId;
    token;
    mediaCallHandlers = new Map();
    constructor(baseUrl, deviceId, token) {
        this.baseUrl = baseUrl;
        this.deviceId = deviceId;
        this.token = token;
    }
    headers() { return { 'content-type': 'application/json', 'X-Synq-Device': this.deviceId, Authorization: `Bearer ${this.token}` }; }
    async send(packet) { const r = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/message`, { method: 'POST', headers: this.headers(), body: JSON.stringify(packet) }); if (!r.ok)
        throw new Error(`ONX send failed: ${r.status}`); }
    async poll() { const r = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/poll`, { headers: this.headers() }); if (!r.ok)
        throw new Error(`ONX poll failed: ${r.status}`); return await r.json(); }
    registerMediaCall(callId, peerId, handle) { this.mediaCallHandlers.set(callId, { peerId, handle }); return () => { const current = this.mediaCallHandlers.get(callId); if (current?.handle === handle)
        this.mediaCallHandlers.delete(callId); }; }
    async dispatchMediaFeedback(packets) {
        const handled = [];
        const remaining = [];
        for (const packet of packets) {
            if (packet.kind !== 'media-feedback') {
                remaining.push(packet);
                continue;
            }
            const payload = packet.payload;
            const callId = typeof payload?.callId === 'string' ? payload.callId : '';
            const route = this.mediaCallHandlers.get(callId);
            if (!route || packet.to !== this.deviceId || packet.from !== route.peerId || !payload || !['audio', 'video'].includes(payload.stream) || !['nack', 'pli'].includes(payload.action)) {
                remaining.push(packet);
                continue;
            }
            if (await route.handle(packet))
                handled.push(packet.id);
            else
                remaining.push(packet);
        }
        return { handled, remaining };
    }
    async pollAndDispatchMediaFeedback() { const packets = await this.poll(); const result = await this.dispatchMediaFeedback(packets); if (result.handled.length)
        await this.acknowledge(result.handled); return { packets: result.remaining, handled: result.handled }; }
    async acknowledge(ids) { if (!ids.length)
        return; const r = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/ack`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ ids }) }); if (!r.ok)
        throw new Error(`ONX acknowledgement failed: ${r.status}`); }
    async inviteCall(to, callId) { const now = Date.now(); await this.send({ v: 1, id: crypto.randomUUID(), from: this.deviceId, to, kind: 'call-invite', createdAt: now, expiresAt: now + 60000, hops: 0, maxHops: 12, payload: { callId, codec: 'opus-48khz-mono+h264-avc-sgn2', mode: 'realtime' } }); }
    async sendMediaFeedback(to, callId, stream, firstMissing, count, action) { if (!to || !callId || count < 1 || count > 64)
        throw new Error('Invalid media feedback'); const now = Date.now(); await this.send({ v: 1, id: crypto.randomUUID(), from: this.deviceId, to, kind: 'media-feedback', createdAt: now, expiresAt: now + 5000, hops: 0, maxHops: 4, payload: { callId, stream, firstMissing: String(firstMissing >>> 0), count: String(count), action } }); }
    async uploadEncryptedAttachment(to, attachmentId, ciphertext) {
        if (!/^[0-9a-f-]{36}$/i.test(attachmentId) || ciphertext.length < 28 || ciphertext.length > 20 * 1024 * 1024)
            throw new Error('Invalid attachment');
        const r = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/attachments/${encodeURIComponent(attachmentId)}`, { method: 'PUT', headers: { 'X-Synq-Device': this.deviceId, 'X-Synq-Recipient': to, Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/octet-stream' }, body: toWebArrayBuffer(ciphertext) });
        if (!r.ok)
            throw new Error(`Attachment upload failed: ${r.status}`);
    }
    async downloadEncryptedAttachment(attachmentId) {
        const r = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/attachments/${encodeURIComponent(attachmentId)}`, { headers: { 'X-Synq-Device': this.deviceId, Authorization: `Bearer ${this.token}` } });
        if (!r.ok)
            throw new Error(`Attachment download failed: ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
    }
}
const ODC_MAX_PAYLOAD = 1100;
const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();
/** Browser ODC/1 endpoint. Uses the same authenticated ODC binary frames as native UDP clients,
 * carried over an authenticated WebSocket gateway because browsers cannot open raw UDP sockets.
 * Payload encryption is supplied by the SGN session cipher before sendFrame(). */
export class SynqWebODCVoice {
    baseUrl;
    deviceId;
    token;
    onFrame;
    onError;
    socket;
    sequence = (crypto.getRandomValues(new Uint32Array(1))[0] >>> 0);
    key;
    closed = false;
    sentFrames = new Map();
    mediaFrames = new Map();
    constructor(baseUrl, deviceId, token, onFrame, onError = () => { }) {
        this.baseUrl = baseUrl;
        this.deviceId = deviceId;
        this.token = token;
        this.onFrame = onFrame;
        this.onError = onError;
    }
    async connect() {
        if (this.socket?.readyState === WebSocket.OPEN)
            return;
        this.closed = false;
        this.key = await crypto.subtle.importKey('raw', utf8.encode(this.token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
        const base = this.baseUrl.replace(/\/$/, '');
        const ticketResponse = await fetch(`${base}/v1/voice-ticket`, { method: 'POST', headers: {
                'X-Synq-Device': this.deviceId, Authorization: `Bearer ${this.token}`
            } });
        if (!ticketResponse.ok)
            throw new Error(`ONX voice ticket failed: ${ticketResponse.status}`);
        const { ticket } = await ticketResponse.json();
        const wsBase = base.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
        const ws = new WebSocket(`${wsBase}/v1/voice?ticket=${encodeURIComponent(ticket)}`);
        ws.binaryType = 'arraybuffer';
        this.socket = ws;
        await new Promise((resolve, reject) => {
            ws.onopen = async () => { try {
                ws.send(await this.encode(1, '', new Uint8Array(16), new Uint8Array()));
                resolve();
            }
            catch (e) {
                reject(e);
            } };
            ws.onerror = () => reject(new Error('ONX voice WebSocket connection failed'));
            ws.onclose = () => { if (!this.closed)
                this.onError(new Error('ONX voice connection closed')); };
            ws.onmessage = async (e) => { try {
                if (!(e.data instanceof ArrayBuffer))
                    return;
                const f = await this.decode(new Uint8Array(e.data));
                if (f.type === 2 && f.to === this.deviceId)
                    this.onFrame({ from: f.from, to: f.to, callId: f.callId, sequence: f.sequence, payload: f.payload });
            }
            catch (err) {
                this.onError(err instanceof Error ? err : new Error(String(err)));
            } };
        });
    }
    async sendFrame(to, callId, encryptedPayload, metadata) {
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN)
            throw new Error('ONX voice is not connected');
        if (encryptedPayload.length > ODC_MAX_PAYLOAD)
            throw new Error('ODC voice payload exceeds 1100 bytes');
        const id = uuidToBytes(callId);
        const sequence = this.sequence >>> 0;
        this.sentFrames.set(sequence, { to, callId, payload: encryptedPayload.slice(), at: Date.now() });
        if (metadata) {
            const key = `${metadata.stream}:${metadata.frameId >>> 0}`;
            const entry = this.mediaFrames.get(key) || { to, callId, payloads: [], at: Date.now() };
            entry.payloads.push(encryptedPayload.slice());
            entry.at = Date.now();
            this.mediaFrames.set(key, entry);
        }
        for (const [k, v] of this.mediaFrames)
            if (Date.now() - v.at > 1500)
                this.mediaFrames.delete(k);
        while (this.mediaFrames.size > 128)
            this.mediaFrames.delete(this.mediaFrames.keys().next().value);
        for (const [k, v] of this.sentFrames)
            if (Date.now() - v.at > 1500)
                this.sentFrames.delete(k);
        while (this.sentFrames.size > 256)
            this.sentFrames.delete(this.sentFrames.keys().next().value);
        this.socket.send(await this.encode(2, to, id, encryptedPayload));
    }
    async retransmit(sequence) { const item = this.sentFrames.get(sequence >>> 0); if (!item || Date.now() - item.at > 1500)
        return false; await this.sendFrame(item.to, item.callId, item.payload); return true; }
    async retransmitMediaFrame(stream, frameId) { const item = this.mediaFrames.get(`${stream}:${frameId >>> 0}`); if (!item || Date.now() - item.at > 1500)
        return false; for (const payload of item.payloads)
        await this.sendFrame(item.to, item.callId, payload); return true; }
    close() { this.closed = true; this.sentFrames.clear(); this.mediaFrames.clear(); this.socket?.close(1000, 'Synq voice closed'); this.socket = undefined; }
    async encode(type, to, call, payload) {
        const key = this.key;
        if (!key)
            throw new Error('ODC key unavailable');
        const f = utf8.encode(this.deviceId), t = utf8.encode(to);
        if (f.length < 1 || f.length > 64 || t.length > 64 || call.length !== 16 || payload.length > ODC_MAX_PAYLOAD)
            throw new Error('Invalid ODC frame');
        const body = new Uint8Array(30 + f.length + t.length + payload.length);
        const v = new DataView(body.buffer);
        body.set([79, 78, 88, 68, 1, type, f.length, t.length], 0);
        v.setUint32(8, this.sequence++ >>> 0);
        body.set(call, 12);
        v.setUint16(28, payload.length);
        body.set(f, 30);
        body.set(t, 30 + f.length);
        body.set(payload, 30 + f.length + t.length);
        const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, body));
        const out = new Uint8Array(body.length + mac.length);
        out.set(body);
        out.set(mac, body.length);
        return out.buffer;
    }
    async decode(data) {
        const key = this.key;
        if (!key || data.length < 62 || data[0] !== 79 || data[1] !== 78 || data[2] !== 88 || data[3] !== 68 || data[4] !== 1)
            throw new Error('Invalid ODC response');
        const v = new DataView(data.buffer, data.byteOffset, data.byteLength), fl = data[6], tl = data[7], pl = v.getUint16(28);
        if (!fl || fl > 64 || tl > 64 || pl > ODC_MAX_PAYLOAD || data.length !== 30 + fl + tl + pl + 32)
            throw new Error('Invalid ODC lengths');
        const body = data.subarray(0, data.length - 32), mac = data.subarray(data.length - 32);
        if (!await crypto.subtle.verify('HMAC', key, toWebArrayBuffer(mac), toWebArrayBuffer(body)))
            throw new Error('ODC authentication failed');
        const a = 30, b = a + fl, c = b + tl;
        return { type: data[5], from: fromUtf8.decode(data.subarray(a, b)), to: fromUtf8.decode(data.subarray(b, c)), sequence: v.getUint32(8), callId: bytesToUuid(data.subarray(12, 28)), payload: data.slice(c, c + pl) };
    }
}
function uuidToBytes(value) {
    const hex = value.replace(/-/g, '');
    if (!/^[0-9a-fA-F]{32}$/.test(hex))
        throw new Error('callId must be a UUID');
    return Uint8Array.from(hex.match(/../g), x => parseInt(x, 16));
}
function bytesToUuid(b) {
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** Browser SNC capture/playback engine. Emits 20 ms mono PCM16 frames at 16 kHz.
 * Supply SGN encrypt/decrypt callbacks; plaintext audio is never sent by this class. */
export class SynqWebSNC {
    encrypt;
    decrypt;
    sendEncryptedFrame;
    context;
    stream;
    source;
    processor;
    pending = [];
    playbackAt = 0;
    resamplePhase = 0;
    constructor(encrypt, decrypt, sendEncryptedFrame) {
        this.encrypt = encrypt;
        this.decrypt = decrypt;
        this.sendEncryptedFrame = sendEncryptedFrame;
    }
    async start() {
        if (this.context)
            return;
        if (!navigator.mediaDevices?.getUserMedia)
            throw new Error('Microphone access requires HTTPS or localhost and browser permission');
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        this.context = new AudioContext({ sampleRate: 16000 });
        await this.context.resume();
        this.source = this.context.createMediaStreamSource(this.stream);
        this.processor = this.context.createScriptProcessor(1024, 1, 1);
        this.processor.onaudioprocess = event => {
            const input = event.inputBuffer.getChannelData(0);
            const ratio = event.inputBuffer.sampleRate / 16000;
            for (let pos = this.resamplePhase; pos < input.length; pos += ratio) {
                const i = Math.floor(pos), frac = pos - i, next = Math.min(i + 1, input.length - 1);
                this.pending.push(Math.max(-1, Math.min(1, input[i] * (1 - frac) + input[next] * frac)));
            }
            this.resamplePhase = (this.resamplePhase + Math.ceil((input.length - this.resamplePhase) / ratio) * ratio) - input.length;
            while (this.pending.length >= 320) {
                const samples = this.pending.splice(0, 320), pcm = new Uint8Array(640), view = new DataView(pcm.buffer);
                for (let i = 0; i < 320; i++)
                    view.setInt16(i * 2, Math.round(samples[i] * 32767), true);
                void this.encrypt(pcm).then(frame => this.sendEncryptedFrame(frame)).catch(() => { });
            }
        };
        this.source.connect(this.processor);
        this.processor.connect(this.context.destination);
    }
    async receiveEncryptedFrame(frame) {
        if (!this.context)
            return;
        const pcm = await this.decrypt(frame);
        if (pcm.byteLength !== 640)
            throw new Error('Invalid SNC PCM16 frame');
        const samples = new Float32Array(320), view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        for (let i = 0; i < 320; i++)
            samples[i] = view.getInt16(i * 2, true) / 32768;
        const buffer = this.context.createBuffer(1, 320, 16000);
        buffer.copyToChannel(samples, 0);
        const node = this.context.createBufferSource();
        node.buffer = buffer;
        node.connect(this.context.destination);
        const now = this.context.currentTime;
        this.playbackAt = Math.max(now + 0.03, this.playbackAt);
        node.start(this.playbackAt);
        this.playbackAt += 0.02;
    }
    async stop() {
        this.processor?.disconnect();
        this.source?.disconnect();
        this.stream?.getTracks().forEach(t => t.stop());
        this.processor = undefined;
        this.source = undefined;
        this.stream = undefined;
        this.pending = [];
        this.resamplePhase = 0;
        await this.context?.close();
        this.context = undefined;
        this.playbackAt = 0;
    }
}
/** Creates the common SGN AES-GCM frame codec used by SynqWebSNC. */
export function createSynqWebSgnFrameCodec(sessionKey, callId) {
    const aad = uuidToBytes(callId);
    return {
        async encrypt(pcm16) {
            const nonce = crypto.getRandomValues(new Uint8Array(12));
            const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: toWebArrayBuffer(aad), tagLength: 128 }, sessionKey, toWebArrayBuffer(pcm16)));
            const out = new Uint8Array(nonce.length + encrypted.length);
            out.set(nonce);
            out.set(encrypted, nonce.length);
            return out;
        },
        async decrypt(frame) {
            if (frame.length < 28)
                throw new Error('Invalid SGN frame');
            return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toWebArrayBuffer(frame.subarray(0, 12)), additionalData: toWebArrayBuffer(aad), tagLength: 128 }, sessionKey, toWebArrayBuffer(frame.subarray(12))));
        }
    };
}
/** End-to-end browser A/V call coordinator using the same Opus/H.264 SNM1 media wire as native apps.
 * localPreview is the local <video>; remoteCanvas displays the decrypted remote H.264 stream. */
export class SynqWebCall {
    onx;
    voice;
    peerId;
    callId;
    media;
    constructor(onx, voice, peerId, sessionKey, localPreview, remoteCanvas, callId = crypto.randomUUID(), onError = () => { }) {
        this.onx = onx;
        this.voice = voice;
        this.peerId = peerId;
        this.callId = callId;
        const codec = createSynqWebSgnFrameCodec(sessionKey, callId);
        this.media = new SynqWebRealtimeMedia(voice, localPreview, remoteCanvas, codec.encrypt, codec.decrypt, frame => this.voice.sendFrame(this.peerId, this.callId, frame), peerId, callId, onError, (stream, firstMissing, count, action) => { void this.onx.sendMediaFeedback(this.peerId, this.callId, stream, firstMissing, count, action).catch(onError); });
        this.unregisterFeedback = this.onx.registerMediaCall(this.callId, this.peerId, packet => this.media.handleMediaFeedback(packet));
    }
    unregisterFeedback;
    async start() {
        await this.onx.inviteCall(this.peerId, this.callId);
        await this.voice.connect();
        await this.media.start();
    }
    updateNetworkQuality(sample) { return this.media.updateNetworkQuality(sample); }
    async stop() { this.unregisterFeedback?.(); this.unregisterFeedback = undefined; await this.media.stop(); this.voice.close(); }
}
/** E2E-encrypted ONX text messages. conversationId is a UUID shared by both peers. */
export async function sendSynqEncryptedMessage(onx, to, text, sessionKey, conversationId) {
    if (!text.trim())
        throw new Error('Message cannot be empty');
    const nonce = crypto.getRandomValues(new Uint8Array(12)), aad = uuidToBytes(conversationId);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: toWebArrayBuffer(aad), tagLength: 128 }, sessionKey, toWebArrayBuffer(utf8.encode(text))));
    const frame = new Uint8Array(nonce.length + ciphertext.length);
    frame.set(nonce);
    frame.set(ciphertext, 12);
    const now = Date.now();
    await onx.send({ v: 1, id: crypto.randomUUID(), from: onx.deviceId, to, kind: 'message', createdAt: now, expiresAt: now + 7 * 24 * 60 * 60 * 1000, hops: 0, maxHops: 12, payload: { encryption: 'SGN/1', conversationId, frame: base64url(frame) } });
}
export async function openSynqEncryptedMessage(payload, sessionKey) {
    if (!payload || typeof payload !== 'object')
        throw new Error('Invalid encrypted message');
    const p = payload;
    if (p.encryption !== 'SGN/1' || !p.conversationId || !p.frame)
        throw new Error('Unsupported encrypted message');
    const frame = fromBase64url(p.frame);
    if (frame.length < 28)
        throw new Error('Invalid SGN message frame');
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toWebArrayBuffer(frame.subarray(0, 12)), additionalData: toWebArrayBuffer(uuidToBytes(p.conversationId)), tagLength: 128 }, sessionKey, toWebArrayBuffer(frame.subarray(12)));
    return fromUtf8.decode(plain);
}
function base64url(bytes) { let raw = ''; for (const b of bytes)
    raw += String.fromCharCode(b); return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''); }
function fromBase64url(value) { const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
const toB64Url = (b) => { let s = ''; for (const x of b)
    s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromB64Url = (s) => { const r = atob(s.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
function attachmentAad(id, name, mime, size) { return new TextEncoder().encode(`${id}|${name}|${mime}|${size}`); }
/** Encrypts an image/file locally, uploads only ciphertext, then sends the wrapped file key in ONX. */
export async function sendEncryptedAttachment(onx, to, file, sessionKey, conversationId) {
    if (file.size < 1 || file.size > 20 * 1024 * 1024)
        throw new Error('Attachments must be between 1 byte and 20 MiB');
    const attachmentId = crypto.randomUUID();
    const fileKeyBytes = crypto.getRandomValues(new Uint8Array(32));
    const fileKey = await crypto.subtle.importKey('raw', fileKeyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const fileNonce = crypto.getRandomValues(new Uint8Array(12));
    const aad = attachmentAad(attachmentId, file.name, file.type || 'application/octet-stream', file.size);
    const encryptedFile = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: fileNonce, additionalData: aad, tagLength: 128 }, fileKey, await file.arrayBuffer()));
    const wrapNonce = crypto.getRandomValues(new Uint8Array(12));
    const wrappedKey = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrapNonce, additionalData: new TextEncoder().encode(attachmentId), tagLength: 128 }, sessionKey, fileKeyBytes));
    await onx.uploadEncryptedAttachment(to, attachmentId, encryptedFile);
    const payload = { attachmentId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, fileNonce: toB64Url(fileNonce), wrappedKey: toB64Url(wrappedKey), wrapNonce: toB64Url(wrapNonce), encryption: 'SGN/1-AES256GCM' };
    const now = Date.now();
    await onx.send({ v: 1, id: crypto.randomUUID(), from: onx.deviceId, to, kind: 'attachment', createdAt: now, expiresAt: now + 7 * 24 * 60 * 60 * 1000, hops: 0, maxHops: 12, payload: { ...payload, size: String(payload.size), conversationId } });
    fileKeyBytes.fill(0);
    return payload;
}
/** Downloads and decrypts an attachment message. The ONX server stores only ciphertext. */
export async function openEncryptedAttachment(onx, message, sessionKey) {
    const size = Number(message.size);
    if (message.encryption !== 'SGN/1-AES256GCM' || !Number.isSafeInteger(size) || size < 1 || size > 20 * 1024 * 1024)
        throw new Error('Unsupported attachment');
    const wrapped = fromB64Url(message.wrappedKey);
    const rawKey = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64Url(message.wrapNonce), additionalData: new TextEncoder().encode(message.attachmentId), tagLength: 128 }, sessionKey, wrapped);
    const fileKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
    const encrypted = await onx.downloadEncryptedAttachment(message.attachmentId);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64Url(message.fileNonce), additionalData: attachmentAad(message.attachmentId, message.name, message.mime, size), tagLength: 128 }, fileKey, toWebArrayBuffer(encrypted));
    if (plain.byteLength !== size)
        throw new Error('Attachment size mismatch');
    return { blob: new Blob([plain], { type: message.mime }), name: message.name, mime: message.mime };
}

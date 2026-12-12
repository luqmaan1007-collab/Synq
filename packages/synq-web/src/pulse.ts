import { decodePulseFrame, encodePulseFrame, type PulseFrame } from '@luqmaan772/synq-core';

/** Manual, host-candidate-only WebRTC signaling. No Synq server, STUN or TURN service is used. */
export type SynqPulseSignal = { version: 1; type: 'offer' | 'answer'; sdp: string };

function parseSignal(value: string): SynqPulseSignal {
  if (value.length > 256_000) throw new Error('Pulse signaling data is too large');
  const signal = JSON.parse(value) as Partial<SynqPulseSignal>;
  if (signal.version !== 1 || (signal.type !== 'offer' && signal.type !== 'answer') || typeof signal.sdp !== 'string' || !signal.sdp.length) {
    throw new Error('Invalid Synq Pulse signaling data');
  }
  return signal as SynqPulseSignal;
}

function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error('Pulse ICE gathering timed out')); }, 15_000);
    const changed = () => { if (pc.iceGatheringState === 'complete') { cleanup(); resolve(); } };
    const cleanup = () => { clearTimeout(timeout); pc.removeEventListener('icegatheringstatechange', changed); };
    pc.addEventListener('icegatheringstatechange', changed);
    changed();
  });
}

/**
 * Direct browser peer link. Exchange createOffer() output with the other user,
 * pass it to acceptOffer(), then exchange the returned answer using acceptAnswer().
 * With no STUN/TURN, this is intended for directly reachable peers (typically same LAN).
 */
export class SynqPulseWebPeer {
  private readonly pc: RTCPeerConnection;
  private channel?: RTCDataChannel;
  onFrame?: (frame: PulseFrame) => void;
  onState?: (state: RTCPeerConnectionState) => void;

  constructor() {
    if (typeof RTCPeerConnection === 'undefined') throw new Error('WebRTC is not available in this browser');
    this.pc = new RTCPeerConnection({ iceServers: [] });
    this.pc.onconnectionstatechange = () => this.onState?.(this.pc.connectionState);
    this.pc.ondatachannel = event => this.attach(event.channel);
  }

  private attach(channel: RTCDataChannel) {
    this.channel = channel;
    channel.binaryType = 'arraybuffer';
    channel.onmessage = event => {
      try {
        const bytes = event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : event.data instanceof Blob ? undefined : undefined;
        if (!bytes) throw new Error('Pulse data channel received a non-binary frame');
        this.onFrame?.(decodePulseFrame(bytes));
      } catch (error) {
        this.onState?.('failed');
      }
    };
  }

  async createOffer(): Promise<string> {
    if (this.channel) throw new Error('Pulse offer has already been created');
    this.attach(this.pc.createDataChannel('synq-pulse-v1', { ordered: true }));
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitForIceGathering(this.pc);
    const sdp = this.pc.localDescription?.sdp;
    if (!sdp) throw new Error('Pulse offer generation failed');
    return JSON.stringify({ version: 1, type: 'offer', sdp } satisfies SynqPulseSignal);
  }

  async acceptOffer(offerText: string): Promise<string> {
    const offer = parseSignal(offerText);
    if (offer.type !== 'offer') throw new Error('Expected a Pulse offer');
    await this.pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await waitForIceGathering(this.pc);
    const sdp = this.pc.localDescription?.sdp;
    if (!sdp) throw new Error('Pulse answer generation failed');
    return JSON.stringify({ version: 1, type: 'answer', sdp } satisfies SynqPulseSignal);
  }

  async acceptAnswer(answerText: string): Promise<void> {
    const answer = parseSignal(answerText);
    if (answer.type !== 'answer') throw new Error('Expected a Pulse answer');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
  }

  send(frame: PulseFrame | Uint8Array): void {
    if (!this.channel || this.channel.readyState !== 'open') throw new Error('Pulse peer link is not open');
    const bytes = frame instanceof Uint8Array ? frame : encodePulseFrame(frame);
    if (bytes.byteLength > 1024 * 1024 + 146) throw new Error('Pulse frame is too large');
    this.channel.send(bytes);
  }

  close(): void {
    this.channel?.close();
    this.pc.close();
    this.channel = undefined;
  }
}

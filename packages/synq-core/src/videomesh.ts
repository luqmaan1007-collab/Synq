import { VoidMeshSession, type VoidMeshReceivedFrame } from './voidmesh.js';
export type VideoMeshSignal = { callId:string; codecs:{audio:string;video:string}; video:boolean };
export type VideoMeshMedia = { stream:1|2; frameId:number; payload:Uint8Array };
export interface VideoMeshEngine {
  start(onEncoded:(media:VideoMeshMedia)=>Promise<void>):Promise<void>;
  receive(media:VideoMeshMedia):Promise<void>;
  stop():Promise<void>|void;
}
/** VideoMesh call controller. Platform engines provide Opus/H.264 capture and playout. */
export class VideoMesh {
  private started=false;
  private callPending=false;
  private removeListener:()=>void;
  onIncomingCall?:(signal:VideoMeshSignal)=>void;
  onAnswered?:()=>void;
  onEnded?:()=>void;
  constructor(private session:VoidMeshSession,private engine:VideoMeshEngine,readonly callId:string,private videoEnabled=true) {
    if(!callId) throw new Error('VideoMesh call ID is required');
    this.removeListener=session.addFrameListener(frame=>this.receiveFrame(frame));
  }
  async call():Promise<void> {
    if(this.started||this.callPending) throw new Error('VideoMesh call is already active');
    await this.session.sendControl('call-offer',{callId:this.callId,video:this.videoEnabled,codecs:{audio:'opus/48000',video:'h264/avc'}});
    this.callPending=true;
  }
  async accept():Promise<void> {
    if(this.started) throw new Error('VideoMesh call is already active');
    await this.session.sendControl('call-answer',{callId:this.callId,accepted:true,video:this.videoEnabled,codecs:{audio:'opus/48000',video:'h264/avc'}});
    await this.startEngine();
  }
  async sendMedia(media:VideoMeshMedia):Promise<void> {
    if(!this.started) throw new Error('VideoMesh call has not started');
    await this.session.sendMedia(media.payload,{stream:media.stream,frameId:media.frameId});
  }
  async hangup():Promise<void> {
    if(!this.started&&!this.callPending)return;
    await this.session.sendControl('hangup',{callId:this.callId});
    if(this.started) await this.engine.stop();
    this.started=false; this.callPending=false; this.onEnded?.();
  }
  async close():Promise<void> { this.removeListener(); if(this.started) await this.engine.stop(); this.started=false; this.callPending=false; }
  private async startEngine() { await this.engine.start(media=>this.sendMedia(media)); this.started=true; }
  private async receiveFrame(frame:VoidMeshReceivedFrame):Promise<void> {
    if(frame.type==='media') {
      if(frame.payload.length<5) return;
      const stream=frame.payload[0] as 1|2; if(stream!==1&&stream!==2)return;
      const frameId=new DataView(frame.payload.buffer,frame.payload.byteOffset,frame.payload.byteLength).getUint32(1,false);
      await this.engine.receive({stream,frameId,payload:frame.payload.slice(5)}); return;
    }
    let value:any; try { value=JSON.parse(new TextDecoder().decode(frame.payload)); } catch { return; }
    if(value?.callId!==this.callId)return;
    if(frame.type==='call-offer') this.onIncomingCall?.(value as VideoMeshSignal);
    else if(frame.type==='call-answer') {
      if(this.callPending&&!this.started) { this.callPending=false; await this.startEngine(); }
      this.onAnswered?.();
    } else if(frame.type==='hangup') {
      if(this.started) await this.engine.stop();
      this.started=false; this.callPending=false; this.onEnded?.();
    }
  }
}

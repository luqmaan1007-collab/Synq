import type { VideoMeshEngine, VideoMeshMedia } from '@luqmaan772/synq-core';
import { SynqWebOpus, SynqWebH264, type MediaEncrypt, type MediaDecrypt, type MediaSend } from './media.js';

/** WebCodecs-backed VideoMesh engine: Opus audio and H.264 video over VoidMesh media frames. */
export class SynqWebVideoMeshEngine implements VideoMeshEngine {
  private audio?:SynqWebOpus;
  private video?:SynqWebH264;
  constructor(private readonly localPreview:HTMLVideoElement,private readonly remoteCanvas:HTMLCanvasElement,
    private readonly encrypt:MediaEncrypt,private readonly decrypt:MediaDecrypt,private readonly onError:(error:Error)=>void=()=>{}) {}
  async start(onEncoded:(media:VideoMeshMedia)=>Promise<void>):Promise<void> {
    if(this.audio||this.video)throw new Error('VideoMesh web engine is already started');
    const send:MediaSend=async(encrypted,metadata)=>{
      if(!metadata)throw new Error('VideoMesh media metadata is required');
      const stream=metadata.stream===1?1:metadata.stream===2?2:0;
      if(!stream)throw new Error('Unsupported VideoMesh stream');
      await onEncoded({stream,frameId:metadata.frameId,payload:encrypted});
    };
    const audio=new SynqWebOpus(this.encrypt,this.decrypt,send,this.onError);
    const video=new SynqWebH264(this.localPreview,this.remoteCanvas,this.encrypt,this.decrypt,send,this.onError);
    this.audio=audio;this.video=video;
    try{await audio.start();await video.start();}
    catch(error){await audio.stop();video.stop();this.audio=undefined;this.video=undefined;throw error;}
  }
  async receive(media:VideoMeshMedia):Promise<void> {
    if(media.stream===1){if(!this.audio)throw new Error('VideoMesh audio engine is not started');await this.audio.receive(media.payload);return;}
    if(media.stream===2){if(!this.video)throw new Error('VideoMesh video engine is not started');await this.video.receive(media.payload);return;}
    throw new Error('Unsupported VideoMesh stream');
  }
  async stop():Promise<void>{const audio=this.audio,video=this.video;this.audio=undefined;this.video=undefined;await audio?.stop();video?.stop();}
}

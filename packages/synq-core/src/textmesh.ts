import { VoidMeshSession } from './voidmesh.js';
/** TextMesh: authenticated, acknowledged text delivery over a direct VoidMesh link. */
export class TextMesh {
  constructor(readonly session:VoidMeshSession) {}
  send(text:string):Promise<string> { return this.session.sendText(text); }
  retryUnacknowledged():Promise<number> { return this.session.retryPending(); }
  close():Promise<void> { return this.session.close(); }
}

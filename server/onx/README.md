# Legacy ONX Relay Prototype

**Status: legacy relay-based prototype. This is not Synq VoidMesh and is not required by the proposed serverless architecture.** It remains in the source tree for historical compatibility while the peer-to-peer replacement is designed and implemented.

Do not ask application users to configure an ONX address, relay URL, HTTPS endpoint, VPS or Synq-hosted server for the proposed VoidMesh design.

See [Synq VoidMesh architecture](../../docs/VOIDMESH-DESIGN.md) for the proposed peer identity, discovery, direct-link, secure-channel, multilayer forwarding, messaging and media layers.

The code in this directory still implements a centralized HTTP/UDP relay prototype with device enrollment and disk-persisted message queues. It has not been converted to direct peer-to-peer transport. Do not describe it as serverless, universally reachable or production-ready.

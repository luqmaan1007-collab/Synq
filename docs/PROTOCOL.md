# Synq protocol 1

## Identity and enrollment

A device identifier is an opaque public identifier. ONX enrollment issues a random bearer token. Keep enrollment secrets server-side. The current native clients authenticate transport requests with the issued device token; native SGN key agreement and signed-envelope verification still require full integration before production.

## ONX message envelope

`v,id,from,to,kind,createdAt,expiresAt,hops,maxHops,payload`. ONX accepts v1 envelopes, queues them durably on the single-node JSON store, returns pending messages to authenticated polling clients, and retains them until explicit acknowledgement or expiry. Web clients use ONX HTTPS; Android and iOS use the same HTTP envelope contract.

## ODC voice datagrams

Native Android and iOS clients use ODC/1 over UDP. ODC defines binary framing, addressing, sequence numbers, call IDs, bounded payloads and HMAC-SHA256 authentication. The ONX relay verifies sender authentication and re-signs the forwarded datagram with the recipient's device credential. UDP is the carrier, not the protocol. Browser clients do not have a general-purpose raw UDP API and use ONX HTTPS for messaging.

## Region policy

The launch country allowlist includes all countries in Africa, Asia and Europe, with transcontinental countries listed in both relevant regions. North America and Oceania remain future regions. This is policy data only: real availability depends on deployed ONX infrastructure, network reachability, and applicable local requirements.

## Production gates

Before production, complete native SGN end-to-end session establishment and key rotation; use a production voice codec; implement jitter buffering, packet-loss concealment, congestion control, reconnects and call authorization; add server-side rate limits, abuse controls, clustered durable storage, regional deployment, monitoring, push delivery, penetration testing, load testing and independent security review. ODC HMAC authenticates packets but does not encrypt voice payloads.

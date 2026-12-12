# Synq 4.11.0 — ONX / SGN / ODC / SNC media

Synq is a cross-platform communications SDK and self-hostable ONX relay prototype. It includes shared ONX/1 messaging for web, Android and iOS; ODC/1 relay transport; SGN/2 signed ephemeral key exchange; and client-side encrypted attachment transfer.

**Launch country policy:** all countries in Africa, Asia and Europe. North America and Oceania remain future regions. This is a country eligibility policy, not proof that regional servers have been deployed or that every country has live service coverage.

**No native device mesh, WebRTC or TURN.** Browser messaging and media use authenticated ONX HTTP/WebSocket gateways. Native voice uses Synq's ODC framing over UDP.

## Build and test

- `npm run build`
- `npm test`
- `cd server/onx && go test ./...`
- Android: build with an Android SDK-equipped Gradle runner.
- iOS: build with Xcode and an iOS SDK-equipped runner.

See [`docs/STATUS-4.9.md`](docs/STATUS-4.9.md), [`docs/MEDIA-4.9.md`](docs/MEDIA-4.9.md), and [`docs/SGN2-PROTOCOL.md`](docs/SGN2-PROTOCOL.md). Native call sessions now connect Opus/H.264 capture, SGN encryption, shared SNM1 fragmentation/reassembly, ONX/ODC transport and remote rendering. This source release is **not production-certified** until platform builds and real-device validation pass.


## Adaptive media reliability (4.11.0)

See `docs/QOS-4.10.md` for jitter buffering, loss-recovery primitives, adaptive bitrate and device compatibility. Independent security review remains an external release gate; see `docs/SECURITY-REVIEW.md`.


### 4.11.0 live feedback and native capture adaptation

ONX poll dispatch now routes validated `media-feedback` envelopes to active call sessions on Web, Android and iOS. The web call coordinator registers/unregisters its handler and sends jitter-buffer NACK/PLI feedback through ONX automatically. Android and iOS apply AIMD bitrate, resolution and frame-rate decisions to the live camera capture and recreate the matching H.264 encoder; web retains its WebCodecs adaptive bitrate/resolution/frame-rate path. See `docs/QOS-4.11.md`.

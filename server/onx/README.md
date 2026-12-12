# Synq ONX Node

ONX provides authenticated device enrollment, disk-persisted store-and-forward messages, and the ODC/1 authenticated UDP voice-frame relay. It uses no native device mesh, WebRTC or TURN.

## Run

```sh
SYNQ_ENROLLMENT_KEY='replace-with-a-long-random-secret' \
SYNQ_ALLOWED_ORIGINS='https://your-web-client.example' \
SYNQ_STATE_FILE='./data/onx-state.json' \
go run .
```

HTTP listens on `:8088`; ODC voice UDP listens on `:8089` by default. Put HTTP behind TLS. Configure a strict `SYNQ_ALLOWED_ORIGINS` allowlist for browser clients.

## HTTP protocol

- `POST /v1/enroll` with `{ "id":"synq:device-id", "publicKey":"...", "enrollmentKey":"..." }` issues a bearer token. Enrollment is closed unless `SYNQ_ENROLLMENT_KEY` is configured. Do not embed this server enrollment secret in a public client.
- Authenticated requests send `X-Synq-Device: synq:...` and `Authorization: Bearer ...`.
- `POST /v1/message` accepts a v1 Synq envelope and durably queues it for an enrolled recipient.
- `GET /v1/poll` returns queued, unexpired packets without deleting them.
- `POST /v1/ack` with `{ "ids": ["message-id"] }` removes messages only after the client has processed them.

## ODC/1 voice UDP

Native clients send ODC/1 binary frames to UDP `:8089`. The wire format is documented in `../../docs/ODC-PROTOCOL.md`. Registration and voice packets are authenticated with the sending device token. The relay re-signs forwarded packets using the recipient's device token, so device credentials are not shared between endpoints. Voice payloads must be end-to-end encrypted by SGN before transport.

The relay is best-effort UDP and requires network reachability. The JSON state file is a single-node persistence backend, not a clustered database. This source is not a production-certified multi-region service.

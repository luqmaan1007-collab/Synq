# SGN/2 authenticated session establishment

SGN/2 uses a long-term Ed25519 signing identity and a fresh ephemeral X25519 agreement key for each handshake. Each signed hello binds protocol, role, call UUID, device ID, a 256-bit nonce, signing public key and ephemeral agreement public key. The device ID is derived from the SHA-256 digest of the raw Ed25519 public key.

Both peers order the transcript as initiator hello followed by responder hello, prefixed by the 16-byte call UUID. HKDF-SHA256 uses the transcript hash as salt and `Synq SGN/2 session keys` as info to derive 64 bytes: the first 32 bytes are the AES-256-GCM session key and the second 32 bytes are the HMAC-SHA256 key-confirmation key. Each peer proves possession of the same derived key with a role-specific HMAC over the transcript hash.

A fresh handshake creates a fresh ephemeral X25519 key. Applications must not reuse ephemeral private keys and must discard previous session keys after a successful, authenticated epoch change. This is a signed ephemeral key exchange, not a double-ratchet protocol. Identity-key persistence and recovery are platform application responsibilities and are not yet production-certified.

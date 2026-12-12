package dev.synq.minecraft;

/** Minimal transport-neutral envelope model for Minecraft server adapters. */
public record SynqEnvelope(String id, String from, String to, String kind, long createdAt, long expiresAt, int hops, int maxHops, String payloadJson) {
    public boolean valid(long now) { return id != null && from != null && to != null && expiresAt > now && hops >= 0 && maxHops > 0 && hops <= maxHops; }
}

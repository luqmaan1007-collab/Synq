# Synq for Minecraft / Paper servers

This folder defines the server integration boundary. A Paper plugin must be compiled against the Paper API for the target server version; this archive deliberately does not pretend a generic Java class is a drop-in plugin. The protocol is transport-agnostic: use Synq envelopes for cross-server chat, presence, moderation events and game-state replication. Never expose player IPs or auth tokens in messages.

Suggested plugin events: `PlayerJoinEvent`, `PlayerQuitEvent`, `AsyncChatEvent`. Keep Bukkit API calls on the main thread; network I/O must run asynchronously. Configure explicit server-to-server trust and message allowlists.

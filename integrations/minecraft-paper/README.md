# Synq for Minecraft Java Edition (Paper)

Build this integration as a standalone Paper plugin using the included Gradle build. It deliberately creates **no repeating task, timer, socket, audio engine, video engine, or background thread** while idle. It uses no GPU. Its idle runtime cost is limited to loaded plugin classes and Bukkit command registration; actual CPU/RAM use still depends on the Minecraft server and JVM.

## Commands

- `/synq status` — report bridge status.
- `/synq id` — show the player's stable Minecraft UUID-based Synq identity.
- `/synq msg <player> <message>` — deliver a local in-server message.

The message command is a local Paper feature, not remote Synq delivery. Remote server/player delivery requires an actual reachable peer transport; this plugin does not invent a server endpoint or claim that remote routing is configured.

## Build

From this directory, run `gradle build`. The output plugin JAR is under `build/libs/`. Use Java 21 and a compatible Paper 1.21 server.

## Resource policy

No tick polling is scheduled. Do not add blocking network calls to Bukkit's main thread. If a remote transport is added later, use a bounded executor, bounded queues, explicit timeouts, and close every connection on disable. Voice/video must stay in client apps; a Paper server plugin should not capture media or decode/render video.

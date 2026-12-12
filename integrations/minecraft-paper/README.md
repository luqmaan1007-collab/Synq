# SynqBridge for Minecraft Paper

This Paper plugin is a lightweight, event-driven in-game messaging adapter.

## Commands

- `/synq status` — report plugin state.
- `/synq send <online-player> <message>` — send a private message to an online player.
- `/synq broadcast <message>` — send a server-wide message (operator permission by default).

## Resource behavior

The plugin opens no sockets, starts no background threads, schedules no repeating tasks and performs no idle polling. It uses no GPU. Work happens only when a command is executed, so idle overhead is limited to the plugin's loaded classes and command registration.

## Scope

This adapter currently delivers messages only to players online on the same Paper server. It is not a remote server relay, mobile-app bridge, voice-chat plugin or global Synq peer. Do not expose it as one until an authenticated direct peer adapter is implemented and tested.

## Build

From this directory:

```bash
gradle build
```

The output JAR is under `build/libs/`.

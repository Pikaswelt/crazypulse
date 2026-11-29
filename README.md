# CrazyPulse

Minimalist, **osu!lazer-inspired** rhythm game that turns any **YouTube music video** into a playable chart — standalone on **Windows (`.exe`)**, **Linux (`AppImage` / `.deb` / `.tar.gz`)**, **Arch Linux (`.pacman` / `PKGBUILD`)**, and **Android (`.apk`)**, now with **self-hostable Dedicated Multiplayer Servers**!

## Features

- **Paste YouTube Link & Play:** Automatically downloads the music video + audio locally, analyzes BPM, beat onsets, sustained notes, and drop peaks, and generates 4 difficulties (**Easy**, **Normal**, **Hard**, **Insane**).
- **Dedicated Server Update (v2.0 — Zero Peer-to-Peer):**
  - **Host Your Own Server:** Run the lightweight Node.js or Docker server (`server/`) on Windows, Linux, macOS, Raspberry Pi, or any VPS.
  - **Server Browser with Custom Server Icons:** Save servers, see live ping, player count, MOTD, and each server's custom `server-icon.png` / `.jpg` / `.webp`.
  - **2–8 Player Rooms & Spectator Mode:** Public Room Browser or Private Room Codes with automatic YouTube track download sync gates and clock-synced countdowns.
  - **4 Server Match Modes:** **Classic Versus**, **Sudden Death** (HP drain elimination), **Accuracy Duel** (precision ranked), and **Speed Rush 1.2×** (Nightcore speed battle).
  - **Server-Side Anti-Cheat & Pulse Rating (ELO):** Authoritative score verification, global server leaderboards, per-song top scores, win streaks, and unlockable badges.
  - **Daily Challenge, Featured Song Pool, Live Chat & Web Admin Panel:** Manage icon, MOTD, featured tracks, live announcements, and moderation right from `http://your-server:7331/`.
- **osu!-Style Gameplay:** Hit-Circles, Bézier Sliders, and Drop Spinners rendered at up to **120fps** directly over the playing music video.
- **Dual PC Controls:** Click/drag circles with the **Mouse** *or* press/hold the displayed **Number Keys (`1–4` on Easy, `1–6` on Normal, `1–9` on Hard/Insane)** directly on beat without aiming.
- **Mobile Android Support:** Responsive **Portrait & Landscape** playfields with direct multi-touch tapping & dragging and touch-tuned hitboxes.
- **Local Offline Song Library:** Cached videos, thumbnails, generated beatmaps, favorites, search/filter, personal highscores (`SS`–`D`), and storage cleanup.

## Hosting a CrazyPulse Server

Quick start (Node.js 18+):

```bash
cd server
npm install
npm start
```

Or with Docker Compose:

```bash
cd server
docker compose up -d
```

Drop a `server-icon.png` into `server/data/` (or upload it live in the built-in Web Admin Dashboard at `http://localhost:7331/`).

- **Full Server Hosting Guide:** [`docs/SERVER-HOSTING.md`](docs/SERVER-HOSTING.md) (Config, Icons, Docker, systemd, Caddy/Nginx HTTPS+WSS, Cloudflare Tunnel, Admin Panel, Troubleshooting)
- **Server REST & WebSocket Protocol:** [`docs/SERVER-PROTOCOL.md`](docs/SERVER-PROTOCOL.md)

## Development

```bash
npm install
npm run dev            # Browser preview (supports local MP4 testing + server multiplayer)
npm run electron:dev   # Desktop Electron dev mode with YouTube downloading
npm run server         # Start local CrazyPulse Dedicated Server (after npm --prefix server install)
npm run server:test    # Run server integration tests
```

## Building Installers

### Windows (`.exe`)
```bash
node scripts/prepare-windows-bin.mjs
npm run electron:build
```
Outputs NSIS installer & Portable `.exe` in `release/`.

### Linux (`AppImage`, `.deb`, `.tar.gz`) & Arch Linux (`.pacman`)
```bash
node scripts/prepare-linux-bin.mjs
npm run electron:build:linux
```
Outputs `AppImage`, `.deb`, `.pacman`, and `.tar.gz` in `release/`.

#### Arch Linux Native (`PKGBUILD` with system `electron`, `yt-dlp`, `ffmpeg`)
```bash
cd packaging/arch
makepkg -si
```

### Android (`.apk`)
```bash
npm run cap:sync
cd android
./gradlew assembleDebug
```
Outputs `.apk` in `android/app/build/outputs/apk/debug/app-debug.apk`.

## License

Copyright (c) 2026 Pikaswelt / CrazyPulse — **All Rights Reserved**.
No copying, modification, redistribution, rebranding, or commercial reuse is permitted without explicit written permission. See [`LICENSE`](LICENSE).

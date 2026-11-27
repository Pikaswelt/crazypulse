# CrazyPulse

Minimalist, **osu!lazer-inspired** rhythm game that turns any **YouTube music video** into a playable chart — completely standalone on **Windows (`.exe`)** and **Android (`.apk`)**.

## Features

- **Paste YouTube Link & Play:** Automatically downloads the music video + audio locally, analyzes BPM, beat onsets, sustained notes, and drop peaks, and generates 4 difficulties (**Easy**, **Normal**, **Hard**, **Insane**).
- **osu!-Style Gameplay:** Hit-Circles, Bézier Sliders, and Drop Spinners rendered at up to **120fps** directly over the playing music video.
- **Dual PC Controls:** Click/drag circles with the **Mouse** *or* press/hold the displayed **Number Keys (`1–4` on Easy, `1–6` on Normal, `1–9` on Hard/Insane)** directly on beat without aiming.
- **Mobile Android Support:** Responsive **Portrait & Landscape** playfields with direct multi-touch tapping & dragging and touch-tuned hitboxes.
- **Local Offline Song Library:** Cached videos, thumbnails, generated beatmaps, favorites, search/filter, personal highscores (`SS`–`D`), and storage cleanup.
- **Clean Minimalist Settings:** Music volume (no hit-sounds so you hear pure music), video background dim, and audio offset calibration (`ms`).

## Development

```bash
npm install
npm run dev            # Browser preview (supports local MP4 testing)
npm run electron:dev   # Desktop Electron dev mode with YouTube downloading
```

## Building Installers

### Windows (`.exe`)
```bash
node scripts/prepare-windows-bin.mjs
npm run electron:build
```
Outputs NSIS installer & Portable `.exe` in `release/`.

### Android (`.apk`)
```bash
npm run cap:sync
cd android
./gradlew assembleDebug
```
Outputs `.apk` in `android/app/build/outputs/apk/debug/app-debug.apk`.

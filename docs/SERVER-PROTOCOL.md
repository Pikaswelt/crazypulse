# CrazyPulse Server Protocol v2 (REST & WebSocket)

CrazyPulse Dedicated Servers expose an HTTP REST API and an authoritative WebSocket endpoint (`/ws`) on the same port (default `7331`).

---

## REST Endpoints

All endpoints return JSON (except `/` HTML and `/api/icon` binary image) with permissive CORS headers.

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | Public | Built-in live Server Status & Admin Web Dashboard. |
| `GET` | `/api/health` | Public | Returns `{ ok: true, version, uptimeSec }`. |
| `GET` | `/api/info` | Public | Server metadata for Client Server Browser ping: `name`, `motd`, `version`, `protocolVersion`, `accentColor`, `hasCustomIcon`, `iconUrl`, `iconHash`, `playersOnline`, `maxPlayers`, `maxPlayersPerRoom`, `activeRooms`, `passwordRequired`, `features`, `dailyChallenge`, `publicRooms`, `serverTimeMs`. |
| `GET` | `/api/icon` | Public | Serves the server icon (`image/png`, `image/jpeg`, `image/webp`, or generated `image/svg+xml`) with `ETag` caching. |
| `GET` | `/api/featured` | Public | Returns `{ featuredSongs, dailyChallenge }`. |
| `GET` | `/api/leaderboard` | Public | Returns `{ players, recentMatches, songScores }`. Optional query params `?youtubeId=<11-char>&difficulty=easy\|normal\|hard\|insane`. |
| `GET` | `/api/admin/state` | Bearer `adminToken` | Returns current `settings`, `onlinePlayers`, `rooms`, `bans`. |
| `POST` | `/api/admin/settings` | Bearer `adminToken` | Body: `{ name?, motd?, accentColor? }`. Live-broadcasts `server_info_update`. |
| `POST` | `/api/admin/icon` | Bearer `adminToken` | Body: `{ imageBase64 }` (PNG/JPG/WEBP <= 512 KB) or `{ reset: true }`. |
| `POST` | `/api/admin/broadcast` | Bearer `adminToken` | Body: `{ message }`. Broadcasts `server_announcement` to all connected clients. |
| `POST` | `/api/admin/featured` | Bearer `adminToken` | Body: `{ action: "add", youtubeUrlOrId, title, artist, difficulty }` or `{ action: "remove", youtubeId }`. |
| `POST` | `/api/admin/kick` | Bearer `adminToken` | Body: `{ playerId, ban?: boolean }`. Disconnects and optionally bans player. |

---

## WebSocket Endpoint (`/ws`)

All messages are UTF-8 JSON objects with a `type` discriminator.

### Client → Server

| `type` | Payload Fields | Description |
| :--- | :--- | :--- |
| `ping` | `clientTs` | Latency measurement & server clock synchronization. |
| `auth` | `playerName`, `clientId`, `password?` | Authenticate session. Must be sent before room/chat actions. |
| `create_room` | `name`, `mode`, `isPrivate`, `maxPlayers`, `password?` | Creates a new server-hosted room (`mode`: `classic`, `sudden_death`, `accuracy`, `speed_rush`). |
| `join_room` | `roomId` or `roomCode`, `password?` | Joins an existing room (auto-spectates if match is in progress). |
| `leave_room` | — | Leaves current room and returns to Server Hub. |
| `set_room_mode` | `mode` | Host switches room Match Mode. |
| `toggle_spectator` | — | Toggles between active player and spectator in the room. |
| `select_track` | `track: { youtubeId, title, artist, durationSec, difficulty, expectedNoteCount }` | Host selects track; server assigns authoritative `matchNonce` and starts client sync gate. |
| `download_status` | `status`, `percent`, `message` | Reports YouTube download/analysis progress (`idle`, `fetching`, `downloading`, `analyzing`, `ready`, `error`). |
| `start_match` | — | Host starts match once all active players are `ready`. |
| `live_update` | `matchNonce`, `seq`, `score`, `combo`, `maxCombo`, `hp`, `perfect`, `great`, `ok`, `miss`, `progress`, `failed`, `finished` | Authoritatively verified by server anti-cheat before broadcasting standings. |
| `return_lobby` | — | Forfeits active match or resets results state back to lobby. |
| `chat_send` | `scope: "lobby" \| "room"`, `text` | Rate-limited chat message (max 220 chars). |
| `reaction` | `emote` | Sends quick reaction in room/results (`GG!`, `🔥`, `FC!`, `💀`, `💜`, `Again!`, `⚡`, `👑`). |
| `submit_solo_score` | `youtubeId`, `title`, `difficulty`, `score`, `maxCombo`, `perfect`, `great`, `ok`, `miss`, `expectedNoteCount` | Syncs a verified solo clear to the server's player profile & song leaderboard. |
| `request_leaderboard` | `youtubeId?`, `difficulty?` | Requests fresh leaderboard & recent match data. |

### Server → Client

| `type` | Description |
| :--- | :--- |
| `pong` | `{ clientTs, serverTimeMs }` for RTT & clock offset sync. |
| `welcome` | Full initial snapshot (`playerId`, `profile`, `serverInfo`, `rooms`, `featuredSongs`, `dailyChallenge`, `leaderboard`, `recentMatches`, `chatHistory`, `serverTimeMs`). |
| `auth_error` | Rejection reason (`Invalid password`, `Banned`, `Server full`). |
| `server_info_update` | Live identity/icon/featured song update pushed by admin. |
| `lobby_update` | Live public `rooms[]`, `onlinePlayers[]`, and `playersOnline`. |
| `room_joined` / `room_state` / `room_left` | Authoritative room roster, readiness, mode, and chat snapshot. |
| `track_selected` | Triggers client auto-download sync gate for the selected YouTube track. |
| `match_countdown` | Synchronized `{ startAtUtcMs, matchNonce, mode, track }`. |
| `live_scoreboard` | Server-verified live ranked `standings[]` during gameplay. |
| `match_results` | Official ranked podium with Pulse Rating (ELO) deltas, streaks, badges, and refreshed leaderboard. |
| `chat_message` / `room_reaction` / `server_announcement` | Live communication & admin notices. |
| `solo_score_recorded` / `leaderboard_data` | Updated player profile and leaderboard snapshots. |
| `error` | Recoverable error message (`ROOM_NOT_FOUND`, `ROOM_FULL`, `NOT_READY`, etc.). |

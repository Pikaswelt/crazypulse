import { Difficulty, isOfficialServerAddress } from '../types/game';
import {
  DailyChallenge,
  FeaturedSong,
  LivePlayerStanding,
  MatchMode,
  MatchResultsPayload,
  OnlinePlayerSummary,
  PeerReadyStatus,
  RecentMatchSummary,
  RoomReactionEvent,
  RoomState,
  RoomSummary,
  SelectedMatchTrack,
  ServerAnnouncement,
  ServerChatMessage,
  ServerInfo,
  ServerPlayerProfile,
  resolveServerUrls,
} from './protocol';

export type ServerConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export interface ServerPingResult {
  online: boolean;
  pingMs: number;
  info?: ServerInfo;
  error?: string;
}

export async function pingCrazyPulseServer(
  rawAddress: string,
  timeoutMs = 5000
): Promise<ServerPingResult> {
  let urls;
  try {
    urls = resolveServerUrls(rawAddress);
  } catch (err) {
    return {
      online: false,
      pingMs: 0,
      error: err instanceof Error ? err.message : 'Invalid address',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  try {
    const res = await fetch(`${urls.httpBase}/api/info`, {
      method: 'GET',
      signal: controller.signal,
    });
    const pingMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return { online: false, pingMs, error: `HTTP ${res.status}` };
    }
    const info = (await res.json()) as ServerInfo;
    const iconPath = info.iconUrl || '/api/icon';
    const resolvedIconUrl = iconPath.startsWith('http')
      ? iconPath
      : `${urls.httpBase}${iconPath.startsWith('/') ? '' : '/'}${iconPath}`;

    return {
      online: true,
      pingMs,
      info: {
        ...info,
        resolvedHttpBase: urls.httpBase,
        resolvedIconUrl,
        pingMs,
      },
    };
  } catch (err) {
    return {
      online: false,
      pingMs: 0,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Server timed out'
          : 'Server unreachable',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export interface ServerClientCallbacks {
  onStatusChange: (status: ServerConnectionStatus, info?: string) => void;
  onWelcome: (payload: {
    playerId: string;
    profile: ServerPlayerProfile;
    serverInfo: ServerInfo;
    rooms: RoomSummary[];
    featuredSongs: FeaturedSong[];
    dailyChallenge: DailyChallenge | null;
    leaderboard: ServerPlayerProfile[];
    recentMatches: RecentMatchSummary[];
    chatHistory: ServerChatMessage[];
  }) => void;
  onServerInfoUpdate: (payload: {
    serverInfo: ServerInfo;
    featuredSongs: FeaturedSong[];
    dailyChallenge: DailyChallenge | null;
  }) => void;
  onLobbyUpdate: (payload: {
    rooms: RoomSummary[];
    onlinePlayers: OnlinePlayerSummary[];
    playersOnline: number;
  }) => void;
  onRoomJoined: (room: RoomState) => void;
  onRoomState: (room: RoomState) => void;
  onRoomLeft: () => void;
  onTrackSelected: (track: SelectedMatchTrack, room: RoomState) => void;
  onMatchCountdown: (payload: {
    startAtUtcMs: number;
    matchNonce: string;
    mode: MatchMode;
    track: SelectedMatchTrack;
  }) => void;
  onLiveScoreboard: (payload: {
    matchNonce: string;
    mode: MatchMode;
    standings: LivePlayerStanding[];
  }) => void;
  onMatchResults: (payload: MatchResultsPayload, leaderboard: ServerPlayerProfile[]) => void;
  onChatMessage: (message: ServerChatMessage) => void;
  onRoomReaction: (reaction: RoomReactionEvent) => void;
  onAnnouncement: (announcement: ServerAnnouncement) => void;
  onLeaderboardUpdate: (payload: {
    players: ServerPlayerProfile[];
    recentMatches: RecentMatchSummary[];
  }) => void;
  onProfileUpdate: (profile: ServerPlayerProfile) => void;
  onPingMs: (pingMs: number) => void;
  onError: (message: string) => void;
  onDisconnected: (reason: string) => void;
}

/**
 * Authoritative WebSocket client for CrazyPulse Dedicated Servers.
 * Replaces all PeerJS / P2P logic — rooms, sync gates, anti-cheat, chat, and leaderboards
 * are managed server-side.
 */
export class CrazyPulseServerClient {
  private ws: WebSocket | null = null;
  private httpBase = '';
  private clockOffsetMs = 0; // serverTimeMs - local Date.now()
  private pingInterval: number | null = null;
  private manualClose = false;
  private callbacks: ServerClientCallbacks;

  constructor(callbacks: ServerClientCallbacks) {
    this.callbacks = callbacks;
  }

  public isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  public getHttpBase(): string {
    return this.httpBase;
  }

  public getServerNowMs(): number {
    return Date.now() + this.clockOffsetMs;
  }

  public resolveIconUrl(iconUrl?: string): string {
    if (!iconUrl) return `${this.httpBase}/api/icon`;
    if (iconUrl.startsWith('http')) return iconUrl;
    return `${this.httpBase}${iconUrl.startsWith('/') ? '' : '/'}${iconUrl}`;
  }

  public connect(
    rawAddress: string,
    playerName: string,
    clientId: string,
    password = '',
    avatarId = 'heroine'
  ): void {
    this.disconnect();
    this.manualClose = false;

    let urls;
    try {
      urls = resolveServerUrls(rawAddress);
    } catch (err) {
      this.callbacks.onStatusChange(
        'error',
        err instanceof Error ? err.message : 'Invalid server address'
      );
      return;
    }

    this.httpBase = urls.httpBase;
    this.callbacks.onStatusChange(
      'connecting',
      `Connecting to ${
        isOfficialServerAddress(rawAddress) ? 'CrazyPulse Official' : urls.displayAddress
      }...`
    );

    let ws: WebSocket;
    try {
      ws = new WebSocket(urls.wsUrl);
    } catch (err) {
      this.callbacks.onStatusChange(
        'error',
        err instanceof Error ? err.message : 'Could not open WebSocket connection'
      );
      return;
    }

    this.ws = ws;

    const connectTimeout = window.setTimeout(() => {
      if (ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        this.callbacks.onStatusChange(
          'error',
          'Connection timed out. Check the server address and port.'
        );
      }
    }, 10000);

    ws.onopen = () => {
      window.clearTimeout(connectTimeout);
      this.sendRaw({
        type: 'auth',
        playerName: playerName.trim() || 'PulsePlayer',
        clientId,
        password,
        avatarId,
      });
      this.startPingLoop();
    };

    ws.onmessage = (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      this.handleMessage(msg);
    };

    ws.onerror = () => {
      window.clearTimeout(connectTimeout);
    };

    ws.onclose = (ev) => {
      window.clearTimeout(connectTimeout);
      this.stopPingLoop();
      if (this.ws === ws) {
        this.ws = null;
      }
      if (!this.manualClose) {
        const reason = ev.reason || 'Disconnected from server.';
        this.callbacks.onStatusChange('error', reason);
        this.callbacks.onDisconnected(reason);
      }
    };
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const doPing = () => {
      this.sendRaw({ type: 'ping', clientTs: Date.now() });
    };
    doPing();
    this.pingInterval = window.setInterval(doPing, 10000);
  }

  private stopPingLoop(): void {
    if (this.pingInterval !== null) {
      window.clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private enrichServerInfo(raw: ServerInfo): ServerInfo {
    return {
      ...raw,
      resolvedHttpBase: this.httpBase,
      resolvedIconUrl: this.resolveIconUrl(raw.iconUrl),
    };
  }

  private handleMessage(msg: Record<string, unknown>): void {
    const type = msg.type;

    if (type === 'pong') {
      const clientTs = Number(msg.clientTs) || Date.now();
      const serverTimeMs = Number(msg.serverTimeMs) || Date.now();
      const rtt = Math.max(1, Date.now() - clientTs);
      this.clockOffsetMs = serverTimeMs - (clientTs + rtt / 2);
      this.callbacks.onPingMs(Math.round(rtt / 2));
      return;
    }

    if (type === 'auth_error') {
      const text = String(msg.message || 'Authentication rejected by server.');
      this.callbacks.onStatusChange('error', text);
      this.callbacks.onError(text);
      return;
    }

    if (type === 'welcome') {
      const serverTimeMs = Number(msg.serverTimeMs) || Date.now();
      this.clockOffsetMs = serverTimeMs - Date.now();
      const info = this.enrichServerInfo(msg.serverInfo as ServerInfo);
      this.callbacks.onStatusChange('connected', `Connected to ${info.name}`);
      this.callbacks.onWelcome({
        playerId: String(msg.playerId || ''),
        profile: msg.profile as ServerPlayerProfile,
        serverInfo: info,
        rooms: (msg.rooms as RoomSummary[]) || [],
        featuredSongs: (msg.featuredSongs as FeaturedSong[]) || [],
        dailyChallenge: (msg.dailyChallenge as DailyChallenge | null) || null,
        leaderboard: (msg.leaderboard as ServerPlayerProfile[]) || [],
        recentMatches: (msg.recentMatches as RecentMatchSummary[]) || [],
        chatHistory: (msg.chatHistory as ServerChatMessage[]) || [],
      });
      return;
    }

    if (type === 'server_info_update') {
      this.callbacks.onServerInfoUpdate({
        serverInfo: this.enrichServerInfo(msg.serverInfo as ServerInfo),
        featuredSongs: (msg.featuredSongs as FeaturedSong[]) || [],
        dailyChallenge: (msg.dailyChallenge as DailyChallenge | null) || null,
      });
      return;
    }

    if (type === 'lobby_update') {
      this.callbacks.onLobbyUpdate({
        rooms: (msg.rooms as RoomSummary[]) || [],
        onlinePlayers: (msg.onlinePlayers as OnlinePlayerSummary[]) || [],
        playersOnline: Number(msg.playersOnline) || 0,
      });
      return;
    }

    if (type === 'room_joined') {
      this.callbacks.onRoomJoined(msg.room as RoomState);
      return;
    }

    if (type === 'room_state') {
      this.callbacks.onRoomState(msg.room as RoomState);
      return;
    }

    if (type === 'room_left') {
      this.callbacks.onRoomLeft();
      return;
    }

    if (type === 'track_selected') {
      this.callbacks.onTrackSelected(
        msg.track as SelectedMatchTrack,
        msg.room as RoomState
      );
      return;
    }

    if (type === 'match_countdown') {
      this.callbacks.onMatchCountdown({
        startAtUtcMs: Number(msg.startAtUtcMs) || Date.now() + 3000,
        matchNonce: String(msg.matchNonce || ''),
        mode: (msg.mode as MatchMode) || 'classic',
        track: msg.track as SelectedMatchTrack,
      });
      return;
    }

    if (type === 'live_scoreboard') {
      this.callbacks.onLiveScoreboard({
        matchNonce: String(msg.matchNonce || ''),
        mode: (msg.mode as MatchMode) || 'classic',
        standings: (msg.standings as LivePlayerStanding[]) || [],
      });
      return;
    }

    if (type === 'match_results') {
      this.callbacks.onMatchResults(
        {
          matchNonce: String(msg.matchNonce || ''),
          mode: (msg.mode as MatchMode) || 'classic',
          track: (msg.track as SelectedMatchTrack | null) || null,
          isDraw: Boolean(msg.isDraw),
          results: (msg.results as MatchResultsPayload['results']) || [],
        },
        (msg.leaderboard as ServerPlayerProfile[]) || []
      );
      return;
    }

    if (type === 'chat_message') {
      this.callbacks.onChatMessage(msg.message as ServerChatMessage);
      return;
    }

    if (type === 'room_reaction') {
      this.callbacks.onRoomReaction({
        playerId: String(msg.playerId || ''),
        playerName: String(msg.playerName || ''),
        emote: String(msg.emote || ''),
        at: Number(msg.at) || Date.now(),
      });
      return;
    }

    if (type === 'server_announcement') {
      this.callbacks.onAnnouncement(msg.announcement as ServerAnnouncement);
      return;
    }

    if (type === 'solo_score_recorded') {
      if (msg.profile) this.callbacks.onProfileUpdate(msg.profile as ServerPlayerProfile);
      if (Array.isArray(msg.leaderboard)) {
        this.callbacks.onLeaderboardUpdate({
          players: msg.leaderboard as ServerPlayerProfile[],
          recentMatches: [],
        });
      }
      return;
    }

    if (type === 'leaderboard_data') {
      this.callbacks.onLeaderboardUpdate({
        players: (msg.players as ServerPlayerProfile[]) || [],
        recentMatches: (msg.recentMatches as RecentMatchSummary[]) || [],
      });
      return;
    }

    if (type === 'error') {
      this.callbacks.onError(String(msg.message || 'Server error'));
    }
  }

  public sendRaw(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public createRoom(opts: {
    name: string;
    mode: MatchMode;
    isPrivate: boolean;
    maxPlayers: number;
    password?: string;
  }): void {
    this.sendRaw({ type: 'create_room', ...opts });
  }

  public joinRoom(roomIdOrCode: string, password = ''): void {
    this.sendRaw({ type: 'join_room', roomCode: roomIdOrCode, roomId: roomIdOrCode, password });
  }

  public leaveRoom(): void {
    this.sendRaw({ type: 'leave_room' });
  }

  public setRoomMode(mode: MatchMode): void {
    this.sendRaw({ type: 'set_room_mode', mode });
  }

  public toggleSpectator(): void {
    this.sendRaw({ type: 'toggle_spectator' });
  }

  public selectTrack(track: {
    youtubeId: string;
    title: string;
    artist: string;
    durationSec: number;
    difficulty: Difficulty;
    expectedNoteCount: number;
    hostAlreadyCached?: boolean;
  }): void {
    this.sendRaw({ type: 'select_track', track });
  }

  public sendDownloadStatus(
    status: PeerReadyStatus,
    percent: number,
    message: string,
    trackMeta?: {
      youtubeId: string;
      title: string;
      artist: string;
      durationSec: number;
      expectedNoteCount: number;
    }
  ): void {
    this.sendRaw({ type: 'download_status', status, percent, message, trackMeta });
  }

  public startMatch(): void {
    this.sendRaw({ type: 'start_match' });
  }

  public sendLiveUpdate(payload: {
    matchNonce: string;
    seq: number;
    score: number;
    combo: number;
    maxCombo: number;
    hp: number;
    perfect: number;
    great: number;
    ok: number;
    miss: number;
    progress: number;
    failed: boolean;
    finished: boolean;
  }): void {
    this.sendRaw({ type: 'live_update', ...payload });
  }

  public returnToLobby(): void {
    this.sendRaw({ type: 'return_lobby' });
  }

  public sendChat(scope: 'lobby' | 'room', text: string): void {
    this.sendRaw({ type: 'chat_send', scope, text });
  }

  public sendReaction(emote: string): void {
    this.sendRaw({ type: 'reaction', emote });
  }

  public submitSoloScore(payload: {
    syncKey?: string;
    youtubeId: string;
    title: string;
    artist?: string;
    difficulty: Difficulty;
    gameMode?: string;
    avatarId?: string;
    score: number;
    maxCombo: number;
    perfect: number;
    great: number;
    ok: number;
    miss: number;
    noFail?: boolean;
    failed?: boolean;
    expectedNoteCount: number;
    playedAt?: number;
  }): void {
    this.sendRaw({ type: 'submit_solo_score', ...payload });
  }

  public requestLeaderboard(): void {
    this.sendRaw({ type: 'request_leaderboard' });
  }

  public disconnect(): void {
    this.manualClose = true;
    this.stopPingLoop();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnected');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onStatusChange('disconnected', '');
  }
}

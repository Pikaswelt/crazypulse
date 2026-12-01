import Peer, { DataConnection } from 'peerjs';
import {
  FriendEntry,
  FriendRankInfo,
  FriendStatus,
  GameMode,
  IncomingFriendRequest,
  IncomingLobbyInvite,
  normalizeGameMode,
} from '../types/game';
import { resolveRankTier } from '../engine/localRank';
import { sanitizeText } from './protocol';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const APP_PRESENCE_VERSION = '2.0.14';

type FriendWireMessage =
  | {
      type: 'friend_hello';
      friendCode: string;
      name: string;
      status: FriendStatus;
      appVersion?: string;
      avatarId?: string;
      rank?: FriendRankInfo;
    }
  | {
      type: 'friend_status';
      friendCode: string;
      name: string;
      status: FriendStatus;
      appVersion?: string;
      avatarId?: string;
      rank?: FriendRankInfo;
    }
  | {
      type: 'friend_request';
      friendCode: string;
      name: string;
      appVersion?: string;
      avatarId?: string;
      rank?: FriendRankInfo;
    }
  | {
      type: 'friend_accept';
      friendCode: string;
      name: string;
      status: FriendStatus;
      appVersion?: string;
      avatarId?: string;
      rank?: FriendRankInfo;
    }
  | {
      type: 'lobby_invite';
      friendCode: string;
      name: string;
      roomCode: string;
      serverAddress?: string;
      songTitle?: string;
      gameMode?: GameMode;
    };

export function generateFriendCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (i === 3) out += '-';
  }
  return `CP-${out}`;
}

export function normalizeFriendCode(raw: string): string {
  const clean = raw
    .toUpperCase()
    .replace(/^CP-?/i, '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (clean.length <= 4) return clean ? `CP-${clean}` : '';
  return `CP-${clean.slice(0, 4)}-${clean.slice(4)}`;
}

export function isValidFriendCode(raw: string): boolean {
  return /^CP-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalizeFriendCode(raw));
}

async function deriveFriendPeerId(friendCode: string): Promise<string> {
  const norm = normalizeFriendCode(friendCode);
  const enc = new TextEncoder().encode(`crazypulse-friend-presence-v1:${norm}`);
  const hashBuf = await crypto.subtle.digest('SHA-256', enc);
  const hex = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 28);
  return `cpfr-${hex}`;
}

function parseFriendRank(raw: unknown): FriendRankInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rpRaw = Number(obj.rp);
  if (!Number.isFinite(rpRaw) || rpRaw < 0) return undefined;
  const rp = Math.min(999999, Math.round(rpRaw));
  const resolved = resolveRankTier(rp);
  const levelRaw = Number(obj.level);
  const clearsRaw = Number(obj.clears);
  const accRaw = Number(obj.avgAccuracy);
  const updatedRaw = Number(obj.updatedAt);

  return {
    rp,
    tierLabel: resolved.tier.label,
    tierColor: resolved.tier.color,
    level: Number.isFinite(levelRaw) ? Math.max(1, Math.min(9999, Math.floor(levelRaw))) : 1,
    clears: Number.isFinite(clearsRaw) ? Math.max(0, Math.min(99999, Math.floor(clearsRaw))) : 0,
    avgAccuracy: Number.isFinite(accRaw)
      ? Math.max(0, Math.min(100, Number(accRaw.toFixed(1))))
      : 0,
    updatedAt: Number.isFinite(updatedRaw) && updatedRaw > 0 ? updatedRaw : Date.now(),
  };
}

function ranksEqual(a?: FriendRankInfo, b?: FriendRankInfo): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.rp === b.rp &&
    a.level === b.level &&
    a.clears === b.clears &&
    a.avgAccuracy === b.avgAccuracy
  );
}

function parseFriendMessage(raw: unknown): FriendWireMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const code = normalizeFriendCode(String(obj.friendCode || ''));
  if (!isValidFriendCode(code)) return null;
  const name = sanitizeText(obj.name, 20, 'Player');
  const appVersion =
    typeof obj.appVersion === 'string' ? sanitizeText(obj.appVersion, 20, '') : undefined;
  const avatarId =
    typeof obj.avatarId === 'string' ? sanitizeText(obj.avatarId, 32, '') : undefined;
  const rank = parseFriendRank(obj.rank);
  const validStatus = (s: unknown): FriendStatus =>
    s === 'online' || s === 'in_lobby' || s === 'in_game' ? s : 'online';

  if (obj.type === 'friend_hello') {
    return {
      type: 'friend_hello',
      friendCode: code,
      name,
      status: validStatus(obj.status),
      appVersion: appVersion || undefined,
      avatarId: avatarId || undefined,
      rank,
    };
  }
  if (obj.type === 'friend_status') {
    return {
      type: 'friend_status',
      friendCode: code,
      name,
      status: validStatus(obj.status),
      appVersion: appVersion || undefined,
      avatarId: avatarId || undefined,
      rank,
    };
  }
  if (obj.type === 'friend_request') {
    return {
      type: 'friend_request',
      friendCode: code,
      name,
      appVersion: appVersion || undefined,
      avatarId: avatarId || undefined,
      rank,
    };
  }
  if (obj.type === 'friend_accept') {
    return {
      type: 'friend_accept',
      friendCode: code,
      name,
      status: validStatus(obj.status),
      appVersion: appVersion || undefined,
      avatarId: avatarId || undefined,
      rank,
    };
  }
  if (obj.type === 'lobby_invite') {
    const roomCode = sanitizeText(obj.roomCode, 16, '');
    if (roomCode.length < 4) return null;
    const serverAddress =
      typeof obj.serverAddress === 'string' ? sanitizeText(obj.serverAddress, 180, '') : undefined;
    const songTitle =
      typeof obj.songTitle === 'string' ? sanitizeText(obj.songTitle, 100, '') : undefined;
    return {
      type: 'lobby_invite',
      friendCode: code,
      name,
      roomCode,
      serverAddress: serverAddress || undefined,
      songTitle: songTitle || undefined,
      gameMode: normalizeGameMode(obj.gameMode),
    };
  }
  return null;
}

export interface FriendsPresenceCallbacks {
  onStatusUpdate: (
    friendCode: string,
    status: FriendStatus,
    name?: string,
    appVersion?: string,
    avatarId?: string,
    rank?: FriendRankInfo
  ) => void;
  onFriendRequest: (req: IncomingFriendRequest) => void;
  onFriendAccepted: (
    friendCode: string,
    name: string,
    appVersion?: string,
    avatarId?: string,
    rank?: FriendRankInfo
  ) => void;
  onLobbyInvite: (invite: IncomingLobbyInvite) => void;
}

/**
 * Serverless P2P Friends Presence, Requests & Lobby Invites via PeerJS.
 */
export class FriendsPresenceManager {
  private peer: Peer | null = null;
  private conns = new Map<string, DataConnection>();
  private myFriendCode: string;
  private myName: string;
  private myStatus: FriendStatus = 'online';
  private myAvatarId = 'heroine';
  private myRank?: FriendRankInfo;
  private friends: FriendEntry[] = [];
  private callbacks: FriendsPresenceCallbacks;
  private pollTimer: number | null = null;
  private destroyed = false;
  private connectingSet = new Set<string>();

  constructor(
    myFriendCode: string,
    myName: string,
    friends: FriendEntry[],
    callbacks: FriendsPresenceCallbacks,
    myAvatarId = 'heroine',
    myRank?: FriendRankInfo
  ) {
    this.myFriendCode = normalizeFriendCode(myFriendCode);
    this.myName = myName;
    this.myAvatarId = myAvatarId;
    this.myRank = myRank;
    this.friends = friends;
    this.callbacks = callbacks;
  }

  public async start(): Promise<void> {
    if (this.destroyed || !isValidFriendCode(this.myFriendCode)) return;
    const peerId = await deriveFriendPeerId(this.myFriendCode);
    if (this.destroyed) return;

    const peer = new Peer(peerId, { debug: 0, config: ICE_CONFIG });
    this.peer = peer;

    peer.on('open', () => {
      this.probeAllFriends();
      if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
      this.pollTimer = window.setInterval(() => {
        this.heartbeatAndProbe();
      }, 10000);
    });

    peer.on('connection', (incoming) => {
      this.attachConnection(incoming);
    });

    peer.on('disconnected', () => {
      if (this.destroyed || peer.destroyed) return;
      window.setTimeout(() => {
        if (!this.destroyed && !peer.destroyed && peer.disconnected) {
          try {
            peer.reconnect();
          } catch {
            // ignore
          }
        }
      }, 2500);
    });

    peer.on('error', () => {
      // Presence errors are non-fatal (friend offline / signaling hiccup)
    });
  }

  public updateSelf(
    name: string,
    status: FriendStatus,
    avatarId?: string,
    rank?: FriendRankInfo
  ): void {
    const nextAvatar = avatarId || this.myAvatarId;
    const nextRank = rank ?? this.myRank;
    const changed =
      this.myName !== name ||
      this.myStatus !== status ||
      this.myAvatarId !== nextAvatar ||
      !ranksEqual(this.myRank, nextRank);
    this.myName = name;
    this.myStatus = status;
    this.myAvatarId = nextAvatar;
    this.myRank = nextRank;
    if (changed) {
      this.broadcastStatus();
    }
  }

  public updateFriendsList(friends: FriendEntry[]): void {
    this.friends = friends;
    this.probeAllFriends();
  }

  private broadcastStatus(): void {
    const msg: FriendWireMessage = {
      type: 'friend_status',
      friendCode: this.myFriendCode,
      name: this.myName,
      status: this.myStatus,
      appVersion: APP_PRESENCE_VERSION,
      avatarId: this.myAvatarId,
      rank: this.myRank,
    };
    for (const conn of this.conns.values()) {
      if (conn.open) {
        try {
          conn.send(msg);
        } catch {
          // ignore
        }
      }
    }
  }

  private heartbeatAndProbe(): void {
    this.broadcastStatus();
    this.probeAllFriends();
  }

  private async probeAllFriends(): Promise<void> {
    if (this.destroyed || !this.peer || this.peer.destroyed) return;
    for (const f of this.friends) {
      const code = normalizeFriendCode(f.friendCode);
      if (!isValidFriendCode(code) || code === this.myFriendCode) continue;
      const existing = this.conns.get(code);
      if (existing && existing.open) continue;
      if (this.connectingSet.has(code)) continue;
      this.connectToFriend(code);
    }
  }

  private async connectToFriend(friendCode: string): Promise<DataConnection | null> {
    if (this.destroyed || !this.peer || this.peer.destroyed) return null;
    this.connectingSet.add(friendCode);
    try {
      const targetPeerId = await deriveFriendPeerId(friendCode);
      if (this.destroyed || !this.peer || this.peer.destroyed) return null;
      const conn = this.peer.connect(targetPeerId, { reliable: true });
      this.attachConnection(conn, friendCode);
      return conn;
    } catch {
      return null;
    } finally {
      window.setTimeout(() => this.connectingSet.delete(friendCode), 5000);
    }
  }

  private attachConnection(conn: DataConnection, knownCode?: string): void {
    let resolvedCode = knownCode || '';

    const sendHello = () => {
      try {
        conn.send({
          type: 'friend_hello',
          friendCode: this.myFriendCode,
          name: this.myName,
          status: this.myStatus,
          appVersion: APP_PRESENCE_VERSION,
          avatarId: this.myAvatarId,
          rank: this.myRank,
        } satisfies FriendWireMessage);

        // If we added this friend while they were offline, deliver request once connected
        if (resolvedCode) {
          const entry = this.friends.find(
            (f) => normalizeFriendCode(f.friendCode) === resolvedCode
          );
          if (entry?.pendingOutbound) {
            conn.send({
              type: 'friend_request',
              friendCode: this.myFriendCode,
              name: this.myName,
              appVersion: APP_PRESENCE_VERSION,
              avatarId: this.myAvatarId,
              rank: this.myRank,
            } satisfies FriendWireMessage);
          }
        }
      } catch {
        // ignore
      }
    };

    if (conn.open) sendHello();
    else conn.on('open', sendHello);

    conn.on('data', (raw) => {
      const msg = parseFriendMessage(raw);
      if (!msg) return;
      resolvedCode = msg.friendCode;
      this.conns.set(resolvedCode, conn);

      if (msg.type === 'friend_hello' || msg.type === 'friend_status') {
        this.callbacks.onStatusUpdate(
          msg.friendCode,
          msg.status,
          msg.name,
          msg.appVersion,
          msg.avatarId,
          msg.rank
        );
      } else if (msg.type === 'friend_request') {
        this.callbacks.onFriendRequest({
          friendCode: msg.friendCode,
          name: msg.name,
          appVersion: msg.appVersion,
          avatarId: msg.avatarId,
          rank: msg.rank,
          receivedAt: Date.now(),
        });
      } else if (msg.type === 'friend_accept') {
        this.callbacks.onFriendAccepted(
          msg.friendCode,
          msg.name,
          msg.appVersion,
          msg.avatarId,
          msg.rank
        );
        this.callbacks.onStatusUpdate(
          msg.friendCode,
          msg.status,
          msg.name,
          msg.appVersion,
          msg.avatarId,
          msg.rank
        );
      } else if (msg.type === 'lobby_invite') {
        this.callbacks.onLobbyInvite({
          id: `${msg.friendCode}-${Date.now()}`,
          fromFriendCode: msg.friendCode,
          fromName: msg.name,
          roomCode: msg.roomCode,
          serverAddress: msg.serverAddress,
          songTitle: msg.songTitle,
          gameMode: msg.gameMode,
          receivedAt: Date.now(),
        });
      }
    });

    const handleClose = () => {
      if (resolvedCode && this.conns.get(resolvedCode) === conn) {
        this.conns.delete(resolvedCode);
        this.callbacks.onStatusUpdate(resolvedCode, 'offline');
      }
    };

    conn.on('close', handleClose);
    conn.on('error', handleClose);
  }

  public async sendFriendRequest(rawTargetCode: string): Promise<boolean> {
    const code = normalizeFriendCode(rawTargetCode);
    if (!isValidFriendCode(code) || code === this.myFriendCode) return false;
    return this.sendOneShot(code, {
      type: 'friend_request',
      friendCode: this.myFriendCode,
      name: this.myName,
      appVersion: APP_PRESENCE_VERSION,
      avatarId: this.myAvatarId,
      rank: this.myRank,
    });
  }

  public async acceptFriendRequest(targetCode: string): Promise<void> {
    const code = normalizeFriendCode(targetCode);
    await this.sendOneShot(code, {
      type: 'friend_accept',
      friendCode: this.myFriendCode,
      name: this.myName,
      status: this.myStatus,
      appVersion: APP_PRESENCE_VERSION,
      avatarId: this.myAvatarId,
      rank: this.myRank,
    });
  }

  public async sendLobbyInvite(
    targetCode: string,
    roomCode: string,
    songTitle?: string,
    gameMode?: GameMode,
    serverAddress?: string
  ): Promise<boolean> {
    const code = normalizeFriendCode(targetCode);
    return this.sendOneShot(code, {
      type: 'lobby_invite',
      friendCode: this.myFriendCode,
      name: this.myName,
      roomCode,
      serverAddress,
      songTitle,
      gameMode,
    });
  }

  private async sendOneShot(
    friendCode: string,
    payload: FriendWireMessage
  ): Promise<boolean> {
    const existing = this.conns.get(friendCode);
    if (existing && existing.open) {
      existing.send(payload);
      return true;
    }

    if (!this.peer || this.peer.destroyed) return false;
    const targetPeerId = await deriveFriendPeerId(friendCode);

    return new Promise((resolve) => {
      if (!this.peer || this.peer.destroyed) {
        resolve(false);
        return;
      }
      const conn = this.peer.connect(targetPeerId, { reliable: true });
      let done = false;
      const timer = window.setTimeout(() => {
        if (!done) {
          done = true;
          resolve(false);
        }
      }, 4500);

      this.attachConnection(conn, friendCode);

      conn.on('open', () => {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          try {
            conn.send(payload);
            resolve(true);
          } catch {
            resolve(false);
          }
        }
      });

      conn.on('error', () => {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          resolve(false);
        }
      });
    });
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const c of this.conns.values()) {
      try {
        c.close();
      } catch {
        // ignore
      }
    }
    this.conns.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}

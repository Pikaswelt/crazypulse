import Peer, { DataConnection } from 'peerjs';
import {
  MAX_LOBBY_PLAYERS,
  P2PMessage,
  derivePeerIdFromCode,
  generateSecureRoomCode,
  parseIncomingP2PMessage,
} from './protocol';

export type P2PRole = 'host' | 'guest';

export type P2PConnectionStatus =
  | 'disconnected'
  | 'creating'
  | 'waiting'
  | 'searching'
  | 'connecting'
  | 'connected'
  | 'error';

export interface P2PSessionCallbacks {
  onStatusChange: (status: P2PConnectionStatus, info?: string) => void;
  onRoleResolved?: (role: P2PRole, myId: string) => void;
  onMessage: (msg: P2PMessage, fromPeerId: string) => void;
  onPeerJoined?: (peerId: string, guestCount: number) => void;
  onPeerLeft?: (peerId: string, guestCount: number) => void;
  onHostDisconnected: (reason?: string) => void;
}

const MATCHMAKING_SLOTS = [
  'crazypulse-mm-global-slot-0',
  'crazypulse-mm-global-slot-1',
  'crazypulse-mm-global-slot-2',
  'crazypulse-mm-global-slot-3',
  'crazypulse-mm-global-slot-4',
  'crazypulse-mm-global-slot-5',
];

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

/**
 * Manages a star-topology DTLS-encrypted WebRTC P2P lobby via PeerJS
 * supporting up to 5 players (1 host + up to 4 guests).
 * Supports Private Room Codes AND zero-server Quick Matchmaking.
 */
export class P2PSession {
  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private guestConns: Map<string, DataConnection> = new Map();
  private peerProtocols: Map<string, number> = new Map();
  private hostProtocol = 2;
  private role: P2PRole = 'host';
  private myId = 'host';
  private roomCode = '';
  private inMatch = false;
  private callbacks: P2PSessionCallbacks;
  private playerName: string;
  private destroyed = false;

  constructor(playerName: string, callbacks: P2PSessionCallbacks) {
    this.playerName = playerName;
    this.callbacks = callbacks;
  }

  public getPeerProtocol(peerId: string): number {
    return this.peerProtocols.get(peerId) ?? 2;
  }

  public getHostProtocol(): number {
    return this.hostProtocol;
  }

  public hasLegacyGuest(): boolean {
    for (const v of this.peerProtocols.values()) {
      if (v < 2) return true;
    }
    return false;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getRole(): P2PRole {
    return this.role;
  }

  public getMyId(): string {
    return this.myId;
  }

  public setInMatch(inMatch: boolean): void {
    this.inMatch = inMatch;
  }

  public isConnected(): boolean {
    if (this.role === 'host') {
      return Array.from(this.guestConns.values()).some((c) => c.open);
    }
    return Boolean(this.hostConn && this.hostConn.open);
  }

  public getGuestCount(): number {
    return this.guestConns.size;
  }

  public async hostRoom(): Promise<string> {
    this.destroy();
    this.destroyed = false;
    this.role = 'host';
    this.myId = 'host';
    this.inMatch = false;
    this.callbacks.onRoleResolved?.('host', 'host');
    this.roomCode = generateSecureRoomCode();
    this.callbacks.onStatusChange('creating', 'Creating encrypted P2P lobby...');

    const peerId = await derivePeerIdFromCode(this.roomCode);

    return new Promise((resolve, reject) => {
      const peer = new Peer(peerId, { debug: 0, config: ICE_CONFIG });
      this.peer = peer;

      peer.on('open', () => {
        this.callbacks.onStatusChange(
          'waiting',
          `Waiting for players to join (1/${MAX_LOBBY_PLAYERS})...`
        );
        resolve(this.roomCode);
      });

      peer.on('connection', (incoming) => {
        this.handleIncomingGuestConnection(incoming);
      });

      peer.on('error', (err) => {
        const msg = err?.message || 'Could not establish P2P signaling';
        this.callbacks.onStatusChange('error', msg);
        reject(new Error(msg));
      });
    });
  }

  public async joinRoom(rawCode: string): Promise<void> {
    this.destroy();
    this.destroyed = false;
    this.role = 'guest';
    this.inMatch = false;
    this.roomCode = rawCode.toUpperCase().trim();
    this.callbacks.onStatusChange('connecting', 'Connecting directly to lobby host...');

    const targetPeerId = await derivePeerIdFromCode(this.roomCode);

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new Peer({ debug: 0, config: ICE_CONFIG });
      this.peer = peer;

      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.callbacks.onStatusChange(
            'error',
            'Room not found or timed out. Double-check the room code.'
          );
          reject(new Error('Room connection timed out'));
        }
      }, 15000);

      peer.on('open', (assignedId) => {
        this.myId = assignedId || 'guest';
        this.callbacks.onRoleResolved?.('guest', this.myId);
        const conn = peer.connect(targetPeerId, { reliable: true });
        this.attachHostConnection(conn, {
          onAccepted: () => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timeout);
              resolve();
            }
          },
          onRejected: (reasonMsg) => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timeout);
              reject(new Error(reasonMsg));
            }
          },
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          const friendly =
            err?.type === 'peer-unavailable'
              ? 'Room code not found. Make sure the host created the room.'
              : err?.message || 'Connection failed.';
          this.callbacks.onStatusChange('error', friendly);
          reject(new Error(friendly));
        }
      });
    });
  }

  /**
   * Zero-server P2P Quick Matchmaking (up to 5 players per lobby):
   * 1. Probes public rendezvous slots for an open lobby (< 5 players & not in match).
   * 2. If none is open, claims the first free slot as Host and accepts up to 4 guests.
   */
  public async findQuickMatch(): Promise<void> {
    this.destroy();
    this.destroyed = false;
    this.inMatch = false;
    this.roomCode = 'QUICK-MATCH';
    this.callbacks.onStatusChange('searching', 'Scanning for online lobbies...');

    // Step 1: Probe waiting/open lobbies as a guest
    for (let i = 0; i < MATCHMAKING_SLOTS.length; i++) {
      if (this.destroyed) return;
      const slotId = MATCHMAKING_SLOTS[i];
      const joined = await this.tryConnectToSlot(slotId, 1800);
      if (joined) {
        this.role = 'guest';
        this.callbacks.onRoleResolved?.('guest', this.myId);
        return;
      }
    }

    if (this.destroyed) return;

    // Step 2: No open lobby found — claim the first available slot as Host
    this.callbacks.onStatusChange(
      'searching',
      'Waiting in Quick Match queue for players...'
    );

    for (let i = 0; i < MATCHMAKING_SLOTS.length; i++) {
      if (this.destroyed) return;
      const slotId = MATCHMAKING_SLOTS[i];
      const claimed = await this.tryClaimSlotAsHost(slotId);
      if (claimed) {
        this.role = 'host';
        this.myId = 'host';
        this.callbacks.onRoleResolved?.('host', 'host');
        return;
      }
    }

    if (!this.destroyed) {
      this.callbacks.onStatusChange(
        'error',
        'All quick match slots are busy right now. Try again in a moment or create a Private Room.'
      );
    }
  }

  private tryConnectToSlot(slotPeerId: string, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.destroyed) {
        resolve(false);
        return;
      }
      const probePeer = new Peer({ debug: 0, config: ICE_CONFIG });
      let done = false;

      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (!ok) {
          try {
            probePeer.destroy();
          } catch {
            // ignore
          }
        }
        resolve(ok);
      };

      const timer = window.setTimeout(() => finish(false), timeoutMs);

      probePeer.on('open', (assignedId) => {
        if (this.destroyed) {
          finish(false);
          return;
        }
        const conn = probePeer.connect(slotPeerId, { reliable: true });
        let rejected = false;

        conn.on('open', () => {
          if (done || this.destroyed) {
            conn.close();
            finish(false);
            return;
          }
          // Wait briefly for either lobby_state/hello (accepted) or room_rejected (full/in_match)
          const acceptTimer = window.setTimeout(() => {
            if (!rejected && !done && !this.destroyed) {
              this.peer = probePeer;
              this.myId = assignedId || 'guest';
              this.role = 'guest';
              this.attachHostConnection(conn);
              finish(true);
            }
          }, 420);

          const onProbeData = (raw: unknown) => {
            const parsed = parseIncomingP2PMessage(raw);
            if (!parsed) return;
            if (parsed.type === 'room_rejected') {
              rejected = true;
              window.clearTimeout(acceptTimer);
              conn.off('data', onProbeData);
              conn.close();
              finish(false);
            } else if (parsed.type === 'lobby_state' || parsed.type === 'hello') {
              window.clearTimeout(acceptTimer);
              conn.off('data', onProbeData);
              if (!done && !this.destroyed) {
                this.peer = probePeer;
                this.myId = assignedId || 'guest';
                this.role = 'guest';
                this.attachHostConnection(conn);
                this.callbacks.onMessage(parsed, 'host');
                finish(true);
              }
            }
          };

          conn.on('data', onProbeData);
          conn.send({
            type: 'hello',
            playerName: this.playerName,
            protocolVersion: 2,
            appVersion: '1.7.0',
          });
        });

        conn.on('error', () => finish(false));
      });

      probePeer.on('error', () => finish(false));
    });
  }

  private tryClaimSlotAsHost(slotPeerId: string): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.destroyed) {
        resolve(false);
        return;
      }
      const hostPeer = new Peer(slotPeerId, { debug: 0, config: ICE_CONFIG });
      let settled = false;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            hostPeer.destroy();
          } catch {
            // ignore
          }
          resolve(false);
        }
      }, 4000);

      hostPeer.on('open', () => {
        if (settled || this.destroyed) {
          hostPeer.destroy();
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        this.peer = hostPeer;

        hostPeer.on('connection', (incoming) => {
          this.handleIncomingGuestConnection(incoming);
        });

        resolve(true);
      });

      hostPeer.on('error', () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          try {
            hostPeer.destroy();
          } catch {
            // ignore
          }
          resolve(false);
        }
      });
    });
  }

  private handleIncomingGuestConnection(incoming: DataConnection): void {
    const peerId = incoming.peer;

    const rejectAndClose = (reason: 'full' | 'in_match', message: string) => {
      const sendReject = () => {
        try {
          incoming.send({ type: 'room_rejected', reason, message });
        } catch {
          // ignore
        }
        window.setTimeout(() => {
          try {
            incoming.close();
          } catch {
            // ignore
          }
        }, 250);
      };
      if (incoming.open) sendReject();
      else incoming.on('open', sendReject);
    };

    if (this.inMatch) {
      rejectAndClose('in_match', 'A match is already in progress in this lobby.');
      return;
    }

    if (this.guestConns.size + 1 >= MAX_LOBBY_PLAYERS) {
      rejectAndClose('full', `Lobby is full (max ${MAX_LOBBY_PLAYERS} players).`);
      return;
    }

    // Replace stale connection with same peerId if reconnecting
    const existing = this.guestConns.get(peerId);
    if (existing) {
      try {
        existing.close();
      } catch {
        // ignore
      }
      this.guestConns.delete(peerId);
    }

    this.guestConns.set(peerId, incoming);

    const handleOpen = () => {
      if (this.guestConns.get(peerId) !== incoming) return;
      this.callbacks.onStatusChange('connected', 'Encrypted P2P lobby active');
      incoming.send({
        type: 'hello',
        playerName: this.playerName,
        protocolVersion: 2,
        appVersion: '1.7.0',
      });
      this.callbacks.onPeerJoined?.(peerId, this.guestConns.size);
    };

    if (incoming.open) {
      handleOpen();
    } else {
      incoming.on('open', handleOpen);
    }

    incoming.on('data', (raw) => {
      const parsed = parseIncomingP2PMessage(raw);
      if (parsed) {
        if (parsed.type === 'hello') {
          this.peerProtocols.set(peerId, parsed.protocolVersion);
        }
        this.callbacks.onMessage(parsed, peerId);
      }
    });

    const handleDisconnect = () => {
      if (this.guestConns.get(peerId) === incoming) {
        this.guestConns.delete(peerId);
        this.peerProtocols.delete(peerId);
        this.callbacks.onPeerLeft?.(peerId, this.guestConns.size);
      }
    };

    incoming.on('close', handleDisconnect);
    incoming.on('error', handleDisconnect);
  }

  private attachHostConnection(
    conn: DataConnection,
    hooks?: { onAccepted?: () => void; onRejected?: (msg: string) => void }
  ): void {
    this.hostConn = conn;
    let settledRejection = false;

    const handleOpen = () => {
      this.callbacks.onStatusChange('connected', 'Encrypted P2P lobby active');
      this.send({
        type: 'hello',
        playerName: this.playerName,
        protocolVersion: 2,
        appVersion: '1.7.0',
      });
      hooks?.onAccepted?.();
    };

    if (conn.open) {
      handleOpen();
    } else {
      conn.on('open', handleOpen);
    }

    conn.on('data', (raw) => {
      const parsed = parseIncomingP2PMessage(raw);
      if (!parsed) return;
      if (parsed.type === 'hello') {
        this.hostProtocol = parsed.protocolVersion;
      }
      if (parsed.type === 'room_rejected') {
        settledRejection = true;
        this.callbacks.onStatusChange('error', parsed.message);
        hooks?.onRejected?.(parsed.message);
        this.destroy();
        this.callbacks.onHostDisconnected(parsed.message);
        return;
      }
      this.callbacks.onMessage(parsed, 'host');
    });

    const handleClose = () => {
      if (this.hostConn === conn) {
        this.hostConn = null;
        if (!settledRejection && !this.destroyed) {
          this.callbacks.onHostDisconnected('Host closed the P2P lobby.');
        }
      }
    };

    conn.on('close', handleClose);
    conn.on('error', handleClose);
  }

  public send(msg: P2PMessage): void {
    if (this.role === 'host') {
      for (const conn of this.guestConns.values()) {
        if (conn.open) {
          conn.send(msg);
        }
      }
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send(msg);
    }
  }

  public sendTo(peerId: string, msg: P2PMessage): void {
    if (this.role !== 'host') return;
    const conn = this.guestConns.get(peerId);
    if (conn && conn.open) {
      conn.send(msg);
    }
  }

  public broadcastExcept(excludePeerId: string, msg: P2PMessage): void {
    if (this.role !== 'host') return;
    for (const [peerId, conn] of this.guestConns.entries()) {
      if (peerId !== excludePeerId && conn.open) {
        conn.send(msg);
      }
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.inMatch = false;
    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {
        // ignore
      }
      this.hostConn = null;
    }
    for (const conn of this.guestConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.guestConns.clear();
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

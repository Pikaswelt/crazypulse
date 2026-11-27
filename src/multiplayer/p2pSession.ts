import Peer, { DataConnection } from 'peerjs';
import {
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
  | 'connecting'
  | 'connected'
  | 'error';

export interface P2PSessionCallbacks {
  onStatusChange: (status: P2PConnectionStatus, info?: string) => void;
  onMessage: (msg: P2PMessage) => void;
  onPeerDisconnected: () => void;
}

/**
 * Manages a 1-to-1 DTLS-encrypted WebRTC P2P session via PeerJS.
 * Host strictly accepts only a single friend connection and locks the room.
 */
export class P2PSession {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private role: P2PRole = 'host';
  private roomCode = '';
  private callbacks: P2PSessionCallbacks;
  private playerName: string;

  constructor(playerName: string, callbacks: P2PSessionCallbacks) {
    this.playerName = playerName;
    this.callbacks = callbacks;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getRole(): P2PRole {
    return this.role;
  }

  public isConnected(): boolean {
    return Boolean(this.conn && this.conn.open);
  }

  public async hostRoom(): Promise<string> {
    this.destroy();
    this.role = 'host';
    this.roomCode = generateSecureRoomCode();
    this.callbacks.onStatusChange('creating', 'Creating encrypted P2P room...');

    const peerId = await derivePeerIdFromCode(this.roomCode);

    return new Promise((resolve, reject) => {
      const peer = new Peer(peerId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
      this.peer = peer;

      peer.on('open', () => {
        this.callbacks.onStatusChange('waiting', 'Waiting for friend to join...');
        resolve(this.roomCode);
      });

      peer.on('connection', (incoming) => {
        // Security: strictly enforce 2-player room lock (reject third parties)
        if (this.conn && this.conn.open) {
          incoming.close();
          return;
        }
        this.attachConnection(incoming);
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
    this.role = 'guest';
    this.roomCode = rawCode.toUpperCase().trim();
    this.callbacks.onStatusChange('connecting', 'Connecting directly to host...');

    const targetPeerId = await derivePeerIdFromCode(this.roomCode);

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new Peer({
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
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

      peer.on('open', () => {
        const conn = peer.connect(targetPeerId, { reliable: true });
        this.attachConnection(conn, () => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timeout);
            resolve();
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          const friendly =
            err?.type === 'peer-unavailable'
              ? 'Room code not found. Make sure your friend created the room.'
              : err?.message || 'Connection failed.';
          this.callbacks.onStatusChange('error', friendly);
          reject(new Error(friendly));
        }
      });
    });
  }

  private attachConnection(conn: DataConnection, onOpenExtra?: () => void): void {
    this.conn = conn;

    conn.on('open', () => {
      this.callbacks.onStatusChange('connected', 'Encrypted P2P connection active');
      this.send({
        type: 'hello',
        playerName: this.playerName,
        protocolVersion: 1,
      });
      onOpenExtra?.();
    });

    conn.on('data', (raw) => {
      const parsed = parseIncomingP2PMessage(raw);
      if (parsed) {
        this.callbacks.onMessage(parsed);
      }
    });

    conn.on('close', () => {
      if (this.conn === conn) {
        this.conn = null;
        this.callbacks.onPeerDisconnected();
      }
    });

    conn.on('error', () => {
      if (this.conn === conn) {
        this.conn = null;
        this.callbacks.onPeerDisconnected();
      }
    });
  }

  public send(msg: P2PMessage): void {
    if (this.conn && this.conn.open) {
      this.conn.send(msg);
    }
  }

  public destroy(): void {
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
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

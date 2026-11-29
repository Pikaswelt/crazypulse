const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DISCORD_CLIENT_ID = '1576390731822792844';
const DISCORD_LARGE_IMAGE =
  'https://raw.githubusercontent.com/Pikaswelt/crazypulse/main/build-resources/icon.png';
const DISCORD_BUTTONS = [
  {
    label: 'Play Now',
    url: 'https://github.com/Pikaswelt/crazypulse/releases/latest',
  },
];

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const RECONNECT_INTERVAL_MS = 15000;

function encodePacket(opcode, payload) {
  const json = JSON.stringify(payload);
  const body = Buffer.from(json, 'utf8');
  const header = Buffer.alloc(8);
  header.writeUInt32LE(opcode, 0);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function sanitizeRpcText(value, fallback, maxLen = 128) {
  const clean = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (clean.length < 2) return fallback;
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function getIpcSocketCandidates() {
  const candidates = [];
  if (process.platform === 'win32') {
    for (let i = 0; i < 10; i++) {
      candidates.push(`\\\\.\\pipe\\discord-ipc-${i}`);
    }
    return candidates;
  }

  const bases = [
    process.env.XDG_RUNTIME_DIR,
    process.env.TMPDIR,
    process.env.TMP,
    process.env.TEMP,
    os.tmpdir(),
    '/tmp',
  ].filter(Boolean);

  const uniqueBases = [...new Set(bases)];
  for (const base of uniqueBases) {
    for (let i = 0; i < 10; i++) {
      candidates.push(path.join(base, `discord-ipc-${i}`));
      candidates.push(path.join(base, 'app', 'com.discordapp.Discord', `discord-ipc-${i}`));
    }
  }
  return candidates;
}

class DiscordRichPresence {
  constructor() {
    this.socket = null;
    this.ready = false;
    this.connecting = false;
    this.enabled = true;
    this.destroyed = false;
    this.reconnectTimer = null;
    this.rxBuffer = Buffer.alloc(0);
    this.sessionStartSec = Math.floor(Date.now() / 1000);
    this.currentPresence = {
      details: 'In Main Menu',
      state: 'CrazyPulse',
    };
  }

  start() {
    if (this.destroyed) return;
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
    }
    this.reconnectTimer = setInterval(() => {
      if (this.enabled && !this.socket && !this.connecting && !this.destroyed) {
        this.connect();
      }
    }, RECONNECT_INTERVAL_MS);

    if (this.enabled) {
      this.connect();
    }
  }

  updatePresence(payload) {
    if (!payload || typeof payload !== 'object') return;
    const nextEnabled = payload.enabled !== false;

    if (!nextEnabled) {
      this.enabled = false;
      this.clearAndDisconnect();
      return;
    }

    const wasDisabled = !this.enabled;
    this.enabled = true;
    this.currentPresence = {
      details: sanitizeRpcText(payload.details, 'In Main Menu'),
      state: sanitizeRpcText(payload.state, 'CrazyPulse'),
      startTimestamp:
        typeof payload.startTimestamp === 'number' && payload.startTimestamp > 0
          ? Math.floor(payload.startTimestamp)
          : undefined,
      endTimestamp:
        typeof payload.endTimestamp === 'number' && payload.endTimestamp > 0
          ? Math.floor(payload.endTimestamp)
          : undefined,
      resetElapsed: Boolean(payload.resetElapsed),
    };

    if (wasDisabled || (!this.socket && !this.connecting)) {
      this.connect();
      return;
    }

    if (this.ready) {
      this.sendActivity();
    }
  }

  connect() {
    if (this.destroyed || !this.enabled || this.connecting || this.socket) return;
    this.connecting = true;
    const candidates = getIpcSocketCandidates();

    const tryNext = (idx) => {
      if (this.destroyed || !this.enabled || idx >= candidates.length) {
        this.connecting = false;
        return;
      }

      const sock = net.createConnection(candidates[idx]);
      let settled = false;

      const onFail = () => {
        if (settled) return;
        settled = true;
        sock.removeAllListeners();
        try {
          sock.destroy();
        } catch {
          // ignore
        }
        tryNext(idx + 1);
      };

      sock.once('error', onFail);
      sock.once('connect', () => {
        if (settled || this.destroyed || !this.enabled) {
          try {
            sock.destroy();
          } catch {
            // ignore
          }
          this.connecting = false;
          return;
        }
        settled = true;
        this.connecting = false;
        sock.removeListener('error', onFail);
        this.attachSocket(sock);
      });
    };

    tryNext(0);
  }

  attachSocket(sock) {
    this.socket = sock;
    this.ready = false;
    this.rxBuffer = Buffer.alloc(0);

    sock.on('data', (chunk) => {
      this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
      this.processRxBuffer();
    });

    const cleanup = () => {
      if (this.socket === sock) {
        this.socket = null;
        this.ready = false;
        this.rxBuffer = Buffer.alloc(0);
      }
    };

    sock.on('close', cleanup);
    sock.on('error', cleanup);

    try {
      sock.write(
        encodePacket(OP_HANDSHAKE, {
          v: 1,
          client_id: DISCORD_CLIENT_ID,
        })
      );
    } catch {
      cleanup();
    }
  }

  processRxBuffer() {
    while (this.rxBuffer.length >= 8) {
      const opcode = this.rxBuffer.readUInt32LE(0);
      const length = this.rxBuffer.readUInt32LE(4);
      if (this.rxBuffer.length < 8 + length) return;

      const bodyBuf = this.rxBuffer.subarray(8, 8 + length);
      this.rxBuffer = this.rxBuffer.subarray(8 + length);

      let data = null;
      try {
        data = JSON.parse(bodyBuf.toString('utf8'));
      } catch {
        data = null;
      }

      if (opcode === OP_PING) {
        try {
          this.socket?.write(encodePacket(OP_PONG, data || {}));
        } catch {
          // ignore
        }
      } else if (opcode === OP_CLOSE) {
        try {
          this.socket?.destroy();
        } catch {
          // ignore
        }
        return;
      } else if (opcode === OP_FRAME && data) {
        if (data.cmd === 'DISPATCH' && data.evt === 'READY') {
          this.ready = true;
          this.sendActivity();
        }
      }
    }
  }

  buildActivityPayload() {
    const p = this.currentPresence || {};
    const activity = {
      details: sanitizeRpcText(p.details, 'In Main Menu'),
      state: sanitizeRpcText(p.state, 'CrazyPulse'),
      assets: {
        large_image: DISCORD_LARGE_IMAGE,
        large_text: 'CrazyPulse',
      },
      buttons: DISCORD_BUTTONS,
      instance: false,
    };

    if (p.startTimestamp && p.endTimestamp && p.endTimestamp > p.startTimestamp) {
      activity.timestamps = {
        start: p.startTimestamp,
        end: p.endTimestamp,
      };
    } else {
      activity.timestamps = {
        start: p.startTimestamp || this.sessionStartSec,
      };
    }

    return activity;
  }

  sendActivity() {
    if (!this.socket || !this.ready || !this.enabled || this.destroyed) return;
    try {
      const frame = encodePacket(OP_FRAME, {
        cmd: 'SET_ACTIVITY',
        args: {
          pid: process.pid,
          activity: this.buildActivityPayload(),
        },
        nonce: crypto.randomUUID(),
      });
      this.socket.write(frame);
    } catch {
      // ignore non-fatal IPC write errors
    }
  }

  clearAndDisconnect() {
    const sock = this.socket;
    this.socket = null;
    this.ready = false;
    this.rxBuffer = Buffer.alloc(0);
    if (!sock) return;

    try {
      sock.write(
        encodePacket(OP_FRAME, {
          cmd: 'SET_ACTIVITY',
          args: {
            pid: process.pid,
            activity: null,
          },
          nonce: crypto.randomUUID(),
        })
      );
    } catch {
      // ignore
    }
    try {
      sock.end();
    } catch {
      // ignore
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearAndDisconnect();
  }
}

module.exports = {
  DiscordRichPresence,
  encodePacket,
  sanitizeRpcText,
  DISCORD_CLIENT_ID,
  DISCORD_LARGE_IMAGE,
  DISCORD_BUTTONS,
};

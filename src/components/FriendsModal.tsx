import React, { useState } from 'react';
import {
  X,
  UserPlus,
  Copy,
  Check,
  Users,
  Send,
  Trash2,
  CheckCircle2,
  XCircle,
  Circle,
} from 'lucide-react';
import {
  FriendLiveState,
  IncomingFriendRequest,
} from '../types/game';
import {
  isValidFriendCode,
  normalizeFriendCode,
} from '../multiplayer/friendsSession';
import { getAvatarUrl } from '../assets/avatars';

interface FriendsModalProps {
  myFriendCode: string;
  friends: FriendLiveState[];
  incomingRequests: IncomingFriendRequest[];
  currentRoomCode: string;
  onClose: () => void;
  onSendFriendRequest: (code: string) => Promise<boolean>;
  onAcceptRequest: (req: IncomingFriendRequest) => void;
  onDeclineRequest: (friendCode: string) => void;
  onRemoveFriend: (friendCode: string) => void;
  onInviteFriend: (friendCode: string) => Promise<boolean>;
}

function formatRelativeTime(ts?: number): string {
  if (!ts) return 'noch nie';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'gerade eben';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `vor ${mins} Min.`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `vor ${days} T.`;
  return new Date(ts).toLocaleDateString();
}

export const FriendsModal: React.FC<FriendsModalProps> = ({
  myFriendCode,
  friends,
  incomingRequests,
  currentRoomCode,
  onClose,
  onSendFriendRequest,
  onAcceptRequest,
  onDeclineRequest,
  onRemoveFriend,
  onInviteFriend,
}) => {
  const [codeInput, setCodeInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [invitedSet, setInvitedSet] = useState<Record<string, boolean>>({});
  const swipeStartRef = React.useRef<{ x: number; y: number } | null>(null);

  const handleDrawerPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleDrawerPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!swipeStartRef.current) return;
    const dx = e.clientX - swipeStartRef.current.x;
    const dy = e.clientY - swipeStartRef.current.y;
    if (dx >= 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swipeStartRef.current = null;
      onClose();
    }
  };

  const handleDrawerPointerUp = () => {
    swipeStartRef.current = null;
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(myFriendCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const norm = normalizeFriendCode(codeInput);
    if (!isValidFriendCode(norm)) {
      setFeedback('Bitte gültigen Freundescode eingeben (z. B. CP-XXXX-XXXX).');
      return;
    }
    if (norm === myFriendCode) {
      setFeedback('Das ist dein eigener Freundescode.');
      return;
    }
    setBusyCode(norm);
    setFeedback('');
    const sentOnline = await onSendFriendRequest(norm);
    setBusyCode(null);
    setCodeInput('');
    setFeedback(
      sentOnline
        ? `Freundschaftsanfrage an ${norm} gesendet!`
        : `${norm} hinzugefügt (wird angefragt, sobald online).`
    );
  };

  const handleInvite = async (friendCode: string) => {
    setBusyCode(friendCode);
    setFeedback('');
    const ok = await onInviteFriend(friendCode);
    setBusyCode(null);
    if (ok) {
      setInvitedSet((prev) => ({ ...prev, [friendCode]: true }));
      setTimeout(() => {
        setInvitedSet((prev) => ({ ...prev, [friendCode]: false }));
      }, 3000);
    } else {
      setFeedback('Einladung fehlgeschlagen – füge unter Multiplayer zuerst einen Server hinzu.');
    }
  };

  const sortedFriends = [...friends].sort((a, b) => {
    const rank = (s: FriendLiveState['status']) =>
      s === 'in_lobby' ? 0 : s === 'online' ? 1 : s === 'in_game' ? 2 : 3;
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    return (b.lastOnlineAt || 0) - (a.lastOnlineAt || 0);
  });

  const statusLabel = (f: FriendLiveState) => {
    if (f.status === 'online') return 'Online';
    if (f.status === 'in_lobby') return 'In Lobby';
    if (f.status === 'in_game') return 'Im Spiel';
    if (f.lastOfflineAt) {
      return `Offline · Zuletzt off ${formatRelativeTime(f.lastOfflineAt)}`;
    }
    if (f.lastOnlineAt) {
      return `Offline · Zuletzt on ${formatRelativeTime(f.lastOnlineAt)}`;
    }
    return 'Offline';
  };

  return (
    <div className="friends-drawer-backdrop" onClick={onClose}>
      <aside
        className="friends-drawer"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={handleDrawerPointerDown}
        onPointerMove={handleDrawerPointerMove}
        onPointerUp={handleDrawerPointerUp}
        onPointerCancel={handleDrawerPointerUp}
        aria-label="Freunde Seitentab"
      >
        <div className="friends-drawer-grip" aria-hidden="true" />
        <div className="modal-header">
          <div className="friends-header-title">
            <Users size={20} />
            <h2>Freunde</h2>
          </div>
          <button className="icon-btn-light" onClick={onClose} aria-label="Schließen">
            <X size={20} />
          </button>
        </div>

        {/* Own Friend Code */}
        <div className="friends-my-code-box">
          <div>
            <span className="friends-code-label">DEIN FREUNDESCODE</span>
            <strong className="friends-code-value">{myFriendCode}</strong>
          </div>
          <button className="btn btn-light-secondary" onClick={handleCopy}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            <span>{copied ? 'Kopiert!' : 'Kopieren'}</span>
          </button>
        </div>

        {/* Add Friend Form */}
        <form className="friends-add-form" onSubmit={handleAddSubmit}>
          <input
            type="text"
            className="settings-text-input"
            placeholder="Freundescode (CP-XXXX-XXXX)..."
            value={codeInput}
            maxLength={14}
            onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
          />
          <button
            type="submit"
            className="btn btn-violet"
            disabled={!codeInput.trim() || busyCode !== null}
          >
            <UserPlus size={16} />
            <span>Adden</span>
          </button>
        </form>

        {feedback && <div className="friends-feedback">{feedback}</div>}

        {/* Incoming Requests */}
        {incomingRequests.length > 0 && (
          <div className="friends-section">
            <span className="friends-section-label">
              FREUNDSCHAFTSANFRAGEN ({incomingRequests.length})
            </span>
            <div className="friends-list">
              {incomingRequests.map((req) => (
                <div key={req.friendCode} className="friend-row is-request">
                  <img
                    src={getAvatarUrl(req.avatarId)}
                    alt=""
                    className="friend-row-avatar"
                  />
                  <div className="friend-row-info">
                    <strong>{req.name}</strong>
                    <span>{req.friendCode}</span>
                  </div>
                  <div className="friend-row-actions">
                    <button
                      className="btn btn-violet btn-xs"
                      onClick={() => onAcceptRequest(req)}
                    >
                      <CheckCircle2 size={14} /> Annehmen
                    </button>
                    <button
                      className="btn btn-light-ghost btn-xs"
                      onClick={() => onDeclineRequest(req.friendCode)}
                    >
                      <XCircle size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Friends List */}
        <div className="friends-section">
          <span className="friends-section-label">
            FREUNDESLISTE ({friends.filter((f) => f.status !== 'offline').length} online /{' '}
            {friends.length} gesamt)
          </span>

          {sortedFriends.length === 0 ? (
            <div className="friends-empty">
              Noch keine Freunde hinzugefügt. Teile deinen Code oder gib oben den Code
              eines Freundes ein!
            </div>
          ) : (
            <div className="friends-list">
              {sortedFriends.map((f) => {
                const isOnline = f.status !== 'offline';
                const invited = Boolean(invitedSet[f.friendCode]);
                return (
                  <div key={f.friendCode} className="friend-row">
                    <img
                      src={getAvatarUrl(f.avatarId)}
                      alt=""
                      className="friend-row-avatar"
                    />
                    <div className="friend-status-dot-wrap">
                      <Circle
                        size={10}
                        className={`friend-dot is-${f.status}`}
                        fill="currentColor"
                      />
                    </div>
                    <div className="friend-row-info">
                      <div className="friend-name-line">
                        <strong>{f.name}</strong>
                        <span className="friend-code-tag">{f.friendCode}</span>
                        {f.rank && (
                          <span
                            className="friend-rank-tag"
                            style={{
                              backgroundColor: `${f.rank.tierColor}1f`,
                              color: f.rank.tierColor,
                              borderColor: `${f.rank.tierColor}55`,
                            }}
                            title={`Level ${f.rank.level} · ${f.rank.clears} Clears · ${f.rank.avgAccuracy.toFixed(1)}% Avg`}
                          >
                            {f.rank.tierLabel} · {f.rank.rp} RP
                          </span>
                        )}
                        {f.appVersion && (
                          <span className="friend-ver-tag">v{f.appVersion}</span>
                        )}
                      </div>
                      <span className={`friend-status-text is-${f.status}`}>
                        {statusLabel(f)}
                        {isOnline && f.lastOnlineAt
                          ? ` · Seit ${formatRelativeTime(f.lastOnlineAt)}`
                          : ''}
                      </span>
                    </div>

                    <div className="friend-row-actions">
                      {isOnline && (
                        <button
                          className="btn btn-violet btn-xs"
                          disabled={busyCode === f.friendCode}
                          onClick={() => handleInvite(f.friendCode)}
                          title={
                            currentRoomCode && currentRoomCode !== 'QUICK-MATCH'
                              ? `In Lobby ${currentRoomCode} einladen`
                              : 'Private Lobby erstellen & einladen'
                          }
                        >
                          {invited ? (
                            <>
                              <Check size={13} /> Eingeladen
                            </>
                          ) : (
                            <>
                              <Send size={13} />{' '}
                              {currentRoomCode && currentRoomCode !== 'QUICK-MATCH'
                                ? 'Einladen'
                                : 'Lobby + Invite'}
                            </>
                          )}
                        </button>
                      )}
                      <button
                        className="icon-btn-sm danger"
                        onClick={() => onRemoveFriend(f.friendCode)}
                        title="Freund entfernen"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};

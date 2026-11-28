import React from 'react';
import { X, Volume2, Sparkles, SunMoon, SlidersHorizontal, User } from 'lucide-react';
import { PlaySettings } from '../types/game';
import { soundEngine } from '../audio/soundEffects';

interface SettingsModalProps {
  settings: PlaySettings;
  onChange: (next: PlaySettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onClose,
}) => {
  const sfxVolume = settings.sfxVolume ?? 0.65;
  const hitSounds = settings.hitSounds ?? true;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card light-modal settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Settings</h2>
          <button
            className="icon-btn-light"
            onClick={() => {
              soundEngine.playUiBack();
              onClose();
            }}
            aria-label="Close settings"
          >
            <X size={20} />
          </button>
        </div>

        <div className="settings-list">
          <div className="setting-row">
            <div className="setting-label-row">
              <span className="setting-title">
                <User size={16} /> Player Name
              </span>
            </div>
            <input
              type="text"
              className="settings-text-input"
              maxLength={20}
              value={settings.playerName ?? 'PulsePlayer'}
              onChange={(e) =>
                onChange({ ...settings, playerName: e.target.value })
              }
              placeholder="PulsePlayer"
            />
          </div>

          <div className="setting-row">
            <div className="setting-label-row">
              <span className="setting-title">
                <Volume2 size={16} /> Music Volume
              </span>
              <span className="setting-value">
                {Math.round(settings.musicVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(settings.musicVolume * 100)}
              onChange={(e) =>
                onChange({ ...settings, musicVolume: Number(e.target.value) / 100 })
              }
            />
          </div>

          <div className="setting-row">
            <div className="setting-label-row">
              <span className="setting-title">
                <Sparkles size={16} /> UI &amp; Effect Sounds
              </span>
              <span className="setting-value">{Math.round(sfxVolume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(sfxVolume * 100)}
              onChange={(e) => {
                const nextVol = Number(e.target.value) / 100;
                soundEngine.configure(nextVol, hitSounds);
                onChange({ ...settings, sfxVolume: nextVol });
              }}
              onMouseUp={() => soundEngine.playUiClick()}
              onTouchEnd={() => soundEngine.playUiClick()}
            />
            <label className="srv-check-field" style={{ paddingBottom: 0, marginTop: 4 }}>
              <input
                type="checkbox"
                checked={hitSounds}
                onChange={(e) => {
                  const next = e.target.checked;
                  soundEngine.configure(sfxVolume, next);
                  if (next) soundEngine.playHit('perfect');
                  onChange({ ...settings, hitSounds: next });
                }}
              />
              <span>Enable Gameplay Hit &amp; Combo Sounds</span>
            </label>
          </div>

          <div className="setting-row">
            <div className="setting-label-row">
              <span className="setting-title">
                <SunMoon size={16} /> Video Background Dim
              </span>
              <span className="setting-value">
                {Math.round(settings.videoDim * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              value={Math.round(settings.videoDim * 100)}
              onChange={(e) =>
                onChange({ ...settings, videoDim: Number(e.target.value) / 100 })
              }
            />
            <span className="setting-hint">
              Higher dim increases circle contrast over bright music videos.
            </span>
          </div>

          <div className="setting-row">
            <div className="setting-label-row">
              <span className="setting-title">
                <SlidersHorizontal size={16} /> Audio Offset
              </span>
              <span className="setting-value">
                {settings.audioOffsetMs > 0
                  ? `+${settings.audioOffsetMs} ms`
                  : `${settings.audioOffsetMs} ms`}
              </span>
            </div>
            <input
              type="range"
              min={-250}
              max={250}
              step={5}
              value={settings.audioOffsetMs}
              onChange={(e) =>
                onChange({ ...settings, audioOffsetMs: Number(e.target.value) })
              }
            />
            <span className="setting-hint">
              Adjust for Bluetooth headphones or mobile audio latency.
            </span>
          </div>
        </div>

        <div className="modal-footer">
          <button
            className="btn btn-light-ghost"
            onClick={() => {
              soundEngine.playUiClick();
              onChange({
                ...settings,
                musicVolume: 0.85,
                sfxVolume: 0.65,
                hitSounds: true,
                videoDim: 0.42,
                audioOffsetMs: 0,
              });
            }}
          >
            Reset Defaults
          </button>
          <button
            className="btn btn-violet"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

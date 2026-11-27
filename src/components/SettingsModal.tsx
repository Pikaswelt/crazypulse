import React from 'react';
import { X, Volume2, SunMoon, SlidersHorizontal, User } from 'lucide-react';
import { PlaySettings } from '../types/game';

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
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card light-modal settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Settings</h2>
          <button className="icon-btn-light" onClick={onClose} aria-label="Close settings">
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
            onClick={() =>
              onChange({
                ...settings,
                musicVolume: 0.85,
                videoDim: 0.42,
                audioOffsetMs: 0,
              })
            }
          >
            Reset Defaults
          </button>
          <button className="btn btn-violet" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

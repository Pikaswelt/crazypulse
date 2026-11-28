import React from 'react';
import { X, Volume2, Sparkles, SunMoon, SlidersHorizontal, User, Gamepad2 } from 'lucide-react';
import { ControllerIconStyle, PlaySettings } from '../types/game';
import { soundEngine } from '../audio/soundEffects';
import { GamepadStatus } from '../input/gamepad';
import { ControllerButtonIcon } from './ControllerIcon';

interface SettingsModalProps {
  settings: PlaySettings;
  gamepad?: GamepadStatus;
  onChange: (next: PlaySettings) => void;
  onClose: () => void;
}

const ICON_STYLE_OPTIONS: { id: ControllerIconStyle; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'xbox', label: 'Xbox' },
  { id: 'playstation', label: 'PlayStation' },
  { id: 'nintendo', label: 'Nintendo' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  gamepad,
  onChange,
  onClose,
}) => {
  const sfxVolume = settings.sfxVolume ?? 0.65;
  const hitSounds = settings.hitSounds ?? true;
  const controllerIcons: ControllerIconStyle = settings.controllerIcons ?? 'auto';
  const controllerSens = settings.controllerSensitivity ?? 1.15;
  const previewBrand =
    controllerIcons === 'auto' ? gamepad?.brand || 'xbox' : controllerIcons;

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

          <div className="setting-row">
            <div className="setting-label-row">
              <span className="setting-title">
                <Gamepad2 size={16} /> Controller &amp; Button Icons
              </span>
              <span className="setting-value">{controllerSens.toFixed(2)}x</span>
            </div>

            <div className={`gp-settings-badge-row ${gamepad?.connected ? '' : 'is-idle'}`}>
              <span>
                {gamepad?.connected
                  ? `Connected: ${gamepad.name}`
                  : 'No controller detected — connect via USB or Bluetooth'}
              </span>
              {gamepad?.connected && (
                <ControllerButtonIcon button="south" brand={previewBrand} size={18} />
              )}
            </div>

            <div className="gp-icon-style-grid">
              {ICON_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`gp-style-btn ${controllerIcons === opt.id ? 'active' : ''}`}
                  onClick={() => {
                    soundEngine.playUiClick();
                    onChange({ ...settings, controllerIcons: opt.id });
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="gp-preview-row" aria-hidden="true">
              <ControllerButtonIcon button="south" brand={previewBrand} size={22} />
              <ControllerButtonIcon button="east" brand={previewBrand} size={22} />
              <ControllerButtonIcon button="west" brand={previewBrand} size={22} />
              <ControllerButtonIcon button="north" brand={previewBrand} size={22} />
              <ControllerButtonIcon button="lb" brand={previewBrand} size={22} />
              <ControllerButtonIcon button="rb" brand={previewBrand} size={22} />
              <ControllerButtonIcon button="dpad-left" brand={previewBrand} size={22} />
              <ControllerButtonIcon button="lstick" brand={previewBrand} size={22} />
            </div>

            <input
              type="range"
              min={50}
              max={250}
              step={5}
              value={Math.round(controllerSens * 100)}
              onChange={(e) =>
                onChange({
                  ...settings,
                  controllerSensitivity: Number(e.target.value) / 100,
                })
              }
            />
            <span className="setting-hint">
              Stick cursor speed ({controllerSens.toFixed(2)}x). Left/Right Stick aims &amp; spins; Face buttons / LB / RB / D-Pad hit circles.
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
                controllerIcons: 'auto',
                controllerSensitivity: 1.15,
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

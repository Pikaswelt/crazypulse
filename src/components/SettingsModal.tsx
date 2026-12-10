import React, { useState } from 'react';
import {
  X,
  Volume2,
  Sparkles,
  SunMoon,
  SlidersHorizontal,
  User,
  Gamepad2,
  Shield,
  Wrench,
  Sun,
  Moon,
} from 'lucide-react';
import { ControllerIconStyle, PlaySettings } from '../types/game';
import { soundEngine } from '../audio/soundEffects';
import { GamepadStatus } from '../input/gamepad';
import { ControllerButtonIcon } from './ControllerIcon';
import { AVATAR_OPTIONS } from '../assets/avatars';

interface SettingsModalProps {
  settings: PlaySettings;
  gamepad?: GamepadStatus;
  onChange: (next: PlaySettings) => void;
  onClose: () => void;
}

type SettingsTab = 'audio' | 'gameplay' | 'controller' | 'profile';

const SETTINGS_TABS: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: 'audio', label: 'Audio', icon: <Volume2 size={14} /> },
  { id: 'gameplay', label: 'Gameplay', icon: <SunMoon size={14} /> },
  { id: 'controller', label: 'Controller', icon: <Gamepad2 size={14} /> },
  { id: 'profile', label: 'Profile', icon: <User size={14} /> },
];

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
  const [activeTab, setActiveTab] = useState<SettingsTab>('audio');

  const sfxVolume = settings.sfxVolume ?? 0.65;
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

        <div className="settings-tabs" role="tablist" aria-label="Settings sections">
          {SETTINGS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`settings-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => {
                soundEngine.playUiClick();
                setActiveTab(tab.id);
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <div className="settings-list">
          {activeTab === 'audio' && (
            <>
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
                    soundEngine.configure(nextVol, false);
                    onChange({ ...settings, sfxVolume: nextVol });
                  }}
                  onMouseUp={() => soundEngine.playUiClick()}
                  onTouchEnd={() => soundEngine.playUiClick()}
                />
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
            </>
          )}

          {activeTab === 'gameplay' && (
            <>
              <div className="setting-row">
                <div className="setting-label-row">
                  <span className="setting-title">
                    {settings.theme === 'dark' ? <Moon size={16} /> : <Sun size={16} />} Design / Theme
                  </span>
                  <span className="setting-value">
                    {settings.theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
                  </span>
                </div>
                <div className="theme-toggle-group">
                  <button
                    type="button"
                    className={`theme-toggle-btn ${settings.theme !== 'dark' ? 'active' : ''}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      onChange({ ...settings, theme: 'light' });
                    }}
                  >
                    <Sun size={15} />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    className={`theme-toggle-btn ${settings.theme === 'dark' ? 'active' : ''}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      onChange({ ...settings, theme: 'dark' });
                    }}
                  >
                    <Moon size={15} />
                    <span>Dark</span>
                  </button>
                </div>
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
                    <Shield size={16} /> Gameplay Assists
                  </span>
                </div>
                <label className="srv-check-field" style={{ paddingBottom: 0 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.noFail)}
                    onChange={(e) => {
                      soundEngine.playUiClick();
                      onChange({ ...settings, noFail: e.target.checked });
                    }}
                  />
                  <span>No-Fail Mode (Keep playing even at 0% HP)</span>
                </label>
                <span className="setting-hint">
                  Tip: Hover-only Vibe Mode can be toggled directly in Song Select.
                </span>
              </div>
            </>
          )}

          {activeTab === 'controller' && (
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
          )}

          {activeTab === 'profile' && (
            <>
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
                <span className="setting-hint">
                  Displayed on local highscores, multiplayer lobbies, and friends lists.
                </span>
              </div>

              <div className="setting-row">
                <div className="setting-label-row">
                  <span className="setting-title">
                    <Sparkles size={16} /> Profile Avatar
                  </span>
                </div>
                <div className="avatar-picker-grid">
                  {AVATAR_OPTIONS.map((av) => {
                    const selected = (settings.avatarId || 'heroine') === av.id;
                    return (
                      <button
                        key={av.id}
                        type="button"
                        className={`avatar-pick-card ${selected ? 'active' : ''}`}
                        onClick={() => {
                          soundEngine.playUiClick();
                          onChange({ ...settings, avatarId: av.id });
                        }}
                      >
                        <img src={av.src} alt={av.label} />
                        <span>{av.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-row">
                  <span className="setting-title">
                    <Sparkles size={16} /> Discord Rich Presence
                  </span>
                </div>
                <label className="srv-check-field" style={{ paddingBottom: 0 }}>
                  <input
                    type="checkbox"
                    checked={settings.discordRichPresence ?? true}
                    onChange={(e) => {
                      soundEngine.playUiClick();
                      onChange({ ...settings, discordRichPresence: e.target.checked });
                    }}
                  />
                  <span>Show current song, lobby &amp; activity on Discord</span>
                </label>
              </div>

              <div className="setting-row">
                <div className="setting-label-row">
                  <span className="setting-title">
                    <Wrench size={16} /> Dev Modus
                  </span>
                </div>
                <label className="srv-check-field" style={{ paddingBottom: 0 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.devMode)}
                    onChange={(e) => {
                      soundEngine.playUiClick();
                      onChange({ ...settings, devMode: e.target.checked });
                    }}
                  />
                  <span>Mini Screen-Tester Button unten rechts auf dem Home Screen anzeigen</span>
                </label>
              </div>
            </>
          )}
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
                hitSounds: false,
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

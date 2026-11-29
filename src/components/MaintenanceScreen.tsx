import React, { useState } from 'react';
import {
  Wrench,
  RefreshCw,
  Clock,
  Sparkles,
  ArrowLeft,
  ShieldAlert,
} from 'lucide-react';
import { soundEngine } from '../audio/soundEffects';
import maintenanceBackdrop from '../assets/maintenance-hero.webp';

interface MaintenanceScreenProps {
  title?: string;
  message?: string;
  etaText?: string;
  isDevPreview?: boolean;
  onRetry?: () => void;
  onExitDevPreview?: () => void;
}

export const MaintenanceScreen: React.FC<MaintenanceScreenProps> = ({
  title = 'Wartungsarbeiten aktiv',
  message = 'CrazyPulse-Server und Online-Dienste erhalten gerade ein Update. Gleich geht es weiter!',
  etaText = 'Voraussichtlich in wenigen Minuten wieder online',
  isDevPreview = false,
  onRetry,
  onExitDevPreview,
}) => {
  const [checking, setChecking] = useState(false);

  const handleRetry = () => {
    soundEngine.playUiClick();
    setChecking(true);
    onRetry?.();
    window.setTimeout(() => setChecking(false), 900);
  };

  return (
    <div className="maintenance-screen">
      <img src={maintenanceBackdrop} alt="" className="maintenance-bg-img" />
      <div className="maintenance-bg-wash" />

      <div className="petal-layer" aria-hidden="true">
        <span className="petal p1" />
        <span className="petal p2" />
        <span className="petal p3" />
        <span className="petal p4" />
      </div>

      <div className="maintenance-card">
        <div className="maintenance-badge-row">
          <span className="maintenance-badge">
            <Wrench size={13} />
            <span>WARTUNGSMODUS</span>
          </span>
          <span className="maintenance-status-pill">
            <ShieldAlert size={13} />
            <span>System-Upgrade</span>
          </span>
        </div>

        <div className="maintenance-icon-orb" aria-hidden="true">
          <Sparkles size={28} />
        </div>

        <h1 className="maintenance-title">{title}</h1>
        <p className="maintenance-message">{message}</p>

        <div className="maintenance-eta-box">
          <Clock size={15} />
          <span>{etaText}</span>
        </div>

        <div className="maintenance-actions">
          <button
            type="button"
            className="btn btn-violet"
            onClick={handleRetry}
            disabled={checking}
          >
            <RefreshCw size={16} className={checking ? 'spin' : ''} />
            <span>{checking ? 'Prüfe Status...' : 'Erneut prüfen'}</span>
          </button>

          {isDevPreview && onExitDevPreview && (
            <button
              type="button"
              className="btn btn-light-secondary"
              onClick={() => {
                soundEngine.playUiBack();
                onExitDevPreview();
              }}
            >
              <ArrowLeft size={16} />
              <span>Zurück (Dev)</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

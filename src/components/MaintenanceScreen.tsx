import React, { useState } from 'react';
import { Wrench, RefreshCw, Clock, ArrowLeft } from 'lucide-react';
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
  message = 'Server & Online-Dienste erhalten gerade ein Update. Gleich geht es weiter.',
  etaText = 'In wenigen Minuten wieder online',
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
        <span className="maintenance-badge">
          <Wrench size={12} />
          <span>WARTUNG</span>
        </span>

        <h1 className="maintenance-title">{title}</h1>
        <p className="maintenance-message">{message}</p>

        <div className="maintenance-eta-line">
          <Clock size={14} />
          <span>{etaText}</span>
        </div>

        <div className="maintenance-actions">
          <button
            type="button"
            className="btn btn-violet"
            onClick={handleRetry}
            disabled={checking}
          >
            <RefreshCw size={15} className={checking ? 'spin' : ''} />
            <span>{checking ? 'Prüfe...' : 'Erneut prüfen'}</span>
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
              <ArrowLeft size={15} />
              <span>Zurück</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

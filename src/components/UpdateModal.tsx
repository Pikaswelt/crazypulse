import React from 'react';
import { Download, Sparkles, Clock, X, Loader2, AlertCircle } from 'lucide-react';
import { AppUpdateInfo, AppUpdateProgress } from '../types/game';

interface UpdateModalProps {
  update: AppUpdateInfo;
  progress: AppUpdateProgress;
  onInstallNow: () => void;
  onDeferNextStart: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  update,
  progress,
  onInstallNow,
  onDeferNextStart,
}) => {
  const isDownloading = progress.status === 'downloading';
  const isInstalling = progress.status === 'installing';
  const isError = progress.status === 'error';

  return (
    <div className="modal-backdrop" onClick={isDownloading ? undefined : onDeferNextStart}>
      <div
        className="modal-card light-modal update-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="update-title-wrap">
            <span className="update-badge">
              <Sparkles size={13} /> UPDATE VERFÜGBAR
            </span>
            <h2>CrazyPulse v{update.latestVersion}</h2>
          </div>
          {!isDownloading && (
            <button
              className="icon-btn-light"
              onClick={onDeferNextStart}
              aria-label="Beim nächsten Start updaten"
              title="Beim nächsten Start automatisch updaten"
            >
              <X size={20} />
            </button>
          )}
        </div>

        <div className="update-version-row">
          <span>Installiert: <strong>v{update.currentVersion}</strong></span>
          <span>→</span>
          <span className="update-new-ver">Neu: <strong>v{update.latestVersion}</strong></span>
        </div>

        {update.releaseNotes && (
          <div className="update-notes-box">
            {update.releaseNotes}
          </div>
        )}

        {(isDownloading || isInstalling) && (
          <div className="update-progress-block">
            <div className="update-progress-top">
              <span>
                <Loader2 size={14} className="spin" /> {progress.message}
              </span>
              <strong>{progress.percent}%</strong>
            </div>
            <div className="update-progress-track">
              <div
                className="update-progress-fill"
                style={{ width: `${Math.max(4, progress.percent)}%` }}
              />
            </div>
          </div>
        )}

        {isError && (
          <div className="mp-error-banner">
            <AlertCircle size={15} />
            <span>{progress.message}</span>
          </div>
        )}

        <div className="update-hint">
          Wenn du jetzt nicht installierst, wird das Update automatisch beim nächsten Start
          installiert.
        </div>

        <div className="modal-footer">
          <button
            className="btn btn-light-ghost"
            onClick={onDeferNextStart}
            disabled={isDownloading}
          >
            <Clock size={16} /> Beim nächsten Start
          </button>
          <button
            className="btn btn-violet"
            onClick={onInstallNow}
            disabled={isDownloading}
          >
            {isDownloading ? (
              <>
                <Loader2 size={16} className="spin" /> Wird geladen...
              </>
            ) : (
              <>
                <Download size={16} /> Jetzt installieren
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

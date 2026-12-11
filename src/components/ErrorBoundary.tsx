import React from 'react';
import {
  AlertTriangle,
  Archive,
  Download,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { exportAllHydratedAuditsFromVault } from '../utils/vaultStorage';
import { createBoundedVaultBackupParts } from '../utils/forensicLogic';
import { triggerFileDownload } from '../utils/exportHelpers';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onResetToVault?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  backupError: string | null;
  backupNotice: string | null;
  backupBusy: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      backupError: null,
      backupNotice: null,
      backupBusy: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage:
        error?.message?.slice(0, 220) || 'Unexpected rendering failure occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('DECKSURGEON ErrorBoundary caught error:', error);
  }

  handleDownloadBackup = async () => {
    this.setState({ backupError: null, backupNotice: null, backupBusy: true });
    try {
      const audits = await exportAllHydratedAuditsFromVault();
      const parts = createBoundedVaultBackupParts(audits);
      const stamp = Date.now();
      for (const part of parts) {
        const suffix =
          part.totalParts > 1 ? `-part-${part.partIndex}-of-${part.totalParts}` : '';
        triggerFileDownload(
          part.json,
          `decksurgeon-vault-backup-${stamp}${suffix}.json`,
          'application/json;charset=utf-8'
        );
      }
      this.setState({
        backupBusy: false,
        backupNotice:
          parts.length > 1
            ? `Exported ${audits.length} audits across ${parts.length} independently restorable backup files.`
            : `Exported ${audits.length} audit(s) to Vault backup.`,
      });
    } catch (err) {
      this.setState({
        backupBusy: false,
        backupError:
          err instanceof Error
            ? `Backup export failed: ${err.message}`
            : 'Backup export failed. Browser storage may be blocked.',
      });
    }
  };

  handleReloadApp = () => {
    window.location.reload();
  };

  handleResetToVault = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onResetToVault?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="min-h-screen bg-[#F4F4F1] text-[#1F2629] flex items-center justify-center p-4 sm:p-6"
      >
        <div className="max-w-lg w-full bg-[#FFFFFF] border border-[#A93124]/45 rounded-[6px] p-5 sm:p-6 space-y-5 shadow-[0_8px_24px_rgba(0,0,0,0.65)]">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-6 h-6 text-[#A93124] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="font-mono-tabular text-[11px] font-semibold tracking-wider uppercase text-[#A93124]">
                Surgical Recovery Console
              </p>
              <h1 className="text-lg font-semibold text-[#1F2629]">
                DECKSURGEON intercepted an unexpected fault
              </h1>
              <p className="text-xs sm:text-sm text-[#465155] leading-relaxed">
                Your saved Audit Vault reports remain intact in browser storage. Reload the app or reset your active view straight to Vault.
              </p>
            </div>
          </div>

          <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#81520C] shrink-0 mt-0.5" />
            <p className="font-mono-tabular text-xs text-[#465155] break-words">
              {this.state.errorMessage}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={this.handleReloadApp}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[4px] bg-[#1F2629] text-[#F4F4F1] text-xs font-bold hover:bg-[#354348] transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reload App
            </button>
            <button
              type="button"
              onClick={this.handleResetToVault}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-[#1F2629] text-xs font-semibold hover:bg-[#DCE4E6] transition-colors"
            >
              <Archive className="w-3.5 h-3.5 text-[#324E5B]" />
              Reset Active View &amp; Go to Vault
            </button>
          </div>

          <button
            type="button"
            disabled={this.state.backupBusy}
            onClick={this.handleDownloadBackup}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[4px] border border-[#D6D8D6] text-[#465155] hover:text-[#1F2629] hover:border-[#ABB1B0] text-xs font-medium transition-colors disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {this.state.backupBusy
              ? 'Preparing Full Vault Backup...'
              : 'Download Vault Backup (.json)'}
          </button>

          {this.state.backupNotice && (
            <p
              role="status"
              className="text-xs text-[#276748] bg-[#276748]/10 border border-[#276748]/35 rounded-[4px] px-3 py-2"
            >
              {this.state.backupNotice}
            </p>
          )}

          {this.state.backupError && (
            <p
              role="alert"
              className="text-xs text-[#A93124] bg-[#A93124]/10 border border-[#A93124]/35 rounded-[4px] px-3 py-2"
            >
              {this.state.backupError}
            </p>
          )}
        </div>
      </div>
    );
  }
}

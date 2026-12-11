import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Download,
  FileText,
  GitCompare,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AssetType, AuditReport } from '../types/audit';
import { getScoreColor } from '../config/appConfig';
import {
  MAX_SNAPSHOT_IMPORT_BYTES,
  MAX_VAULT_BACKUP_IMPORT_BYTES,
  preflightImportFileHeader,
  validateAndSanitizeImportPayload,
} from '../utils/forensicLogic';
import { verifyImportedReportsDecodable } from '../utils/assetIngestion';
import type { VaultDurabilitySummary } from '../utils/vaultStorage';

interface AuditVaultViewProps {
  audits: AuditReport[];
  activeAuditId: string | null;
  durabilitySummary: VaultDurabilitySummary;
  onBeginImportNavigation: () => number;
  onOpenAudit: (audit: AuditReport) => void;
  onOpenPrintReport: (audit: AuditReport) => void;
  onExportSnapshot: (audit: AuditReport) => Promise<void>;
  onDeleteAudit: (id: string) => Promise<void>;
  onImportAudits: (reports: AuditReport[], navSeq?: number) => Promise<AuditReport[] | void>;
  onOpenDeltaCompare: (v1Id: string, v2Id: string) => void;
  onGoToIntake: () => void;
  onShowToast: (type: 'success' | 'warning' | 'error' | 'info', message: string) => void;
}

export const AuditVaultView: React.FC<AuditVaultViewProps> = ({
  audits,
  activeAuditId,
  durabilitySummary,
  onBeginImportNavigation,
  onOpenAudit,
  onOpenPrintReport,
  onExportSnapshot,
  onDeleteAudit,
  onImportAudits,
  onOpenDeltaCompare,
  onGoToIntake,
  onShowToast,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<AssetType | 'all'>('all');
  const [scoreFilter, setScoreFilter] = useState<'all' | 'bleed' | 'friction' | 'ready'>('all');
  const [pendingDelete, setPendingDelete] = useState<AuditReport | null>(null);
  const [comparePickerOpen, setComparePickerOpen] = useState(false);
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredAudits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return audits.filter((a) => {
      if (typeFilter !== 'all' && a.assetType !== typeFilter) return false;
      if (scoreFilter === 'bleed' && a.compositeScore >= 50) return false;
      if (
        scoreFilter === 'friction' &&
        (a.compositeScore < 50 || a.compositeScore >= 75)
      )
        return false;
      if (scoreFilter === 'ready' && a.compositeScore < 75) return false;
      if (q) {
        const hay = `${a.assetTitle} ${a.targetIcp} ${a.verdictBand}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [audits, searchQuery, typeFilter, scoreFilter]);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Capture navigation ownership token SYNCHRONOUSLY when file selection starts,
    // before any async file read, validation, or image decoding occurs.
    const importNavSeq = onBeginImportNavigation();
    setImportError(null);

    try {
      if (file.size === 0) {
        const msg = 'Snapshot file is empty.';
        setImportError(msg);
        onShowToast('error', msg);
        return;
      }
      if (file.size > MAX_VAULT_BACKUP_IMPORT_BYTES) {
        const msg = 'Import file exceeds the 200 MB Vault backup safety limit.';
        setImportError(msg);
        onShowToast('error', msg);
        return;
      }

      // Bounded 4 KiB prefix read before loading full file so oversized single snapshots (25-200 MiB)
      // are rejected without allocating or parsing the full payload in memory.
      if (file.size > MAX_SNAPSHOT_IMPORT_BYTES) {
        const headerPrefix = await file.slice(0, 4096).text();
        const preflight = preflightImportFileHeader(file.size, headerPrefix);
        if (!preflight.ok) {
          setImportError(preflight.error);
          onShowToast('error', preflight.error);
          return;
        }
      }

      const text = await file.text();
      const existingIds = new Set(audits.map((a) => a.id));
      const result = validateAndSanitizeImportPayload(text, file.size, existingIds);
      if (!result.ok) {
        setImportError(result.error);
        onShowToast('error', result.error);
        return;
      }

      // Verify bounded raster decodability in the browser before committing imported assets to Vault
      try {
        await verifyImportedReportsDecodable(result.reports);
      } catch (decodeErr) {
        const msg =
          decodeErr instanceof Error
            ? decodeErr.message
            : 'Import blocked: One or more slide images could not be decoded.';
        setImportError(msg);
        onShowToast('error', msg);
        return;
      }

      await onImportAudits(result.reports, importNavSeq);
      if (result.reports.length === 1) {
        onShowToast('success', `Imported "${result.reports[0].assetTitle}" into Vault.`);
      } else {
        onShowToast(
          'success',
          `Restored ${result.reports.length} audits from Vault backup.`
        );
      }
    } catch {
      const msg = 'Unable to read snapshot file.';
      setImportError(msg);
      onShowToast('error', msg);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLaunchManualCompare = () => {
    if (!compareA || !compareB || compareA === compareB) {
      onShowToast('warning', 'Select two different audits to compare.');
      return;
    }
    setComparePickerOpen(false);
    onOpenDeltaCompare(compareA, compareB);
  };

  const pendingIdSet = useMemo(
    () => new Set(durabilitySummary.pendingIds),
    [durabilitySummary.pendingIds]
  );
  const sessionOnlyIdSet = useMemo(
    () => new Set(durabilitySummary.sessionOnlyIds),
    [durabilitySummary.sessionOnlyIds]
  );

  const storageCaption = useMemo(() => {
    if (durabilitySummary.sessionOnlyCount > 0 && durabilitySummary.durableCount === 0) {
      return `${audits.length} in this session only. Export a copy before closing.`;
    }
    if (durabilitySummary.mode === 'memory_fallback' && audits.length === 0) {
      return 'Browser storage is blocked. Reports will last for this session.';
    }
    if (durabilitySummary.pendingCount > 0 || durabilitySummary.sessionOnlyCount > 0) {
      const unsynced = durabilitySummary.pendingCount + durabilitySummary.sessionOnlyCount;
      return `${durabilitySummary.durableCount} saved on this device · ${unsynced} waiting to save`;
    }
    return `${durabilitySummary.durableCount} ${durabilitySummary.durableCount === 1 ? 'report' : 'reports'} saved on this device`;
  }, [audits.length, durabilitySummary]);

  return (
    <main className="ds-report-view max-w-[1440px] mx-auto px-3 sm:px-5 py-5 space-y-4">
      {/* Header & Global Actions */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[#1F2629] tracking-[-0.02em]">
            Saved reports
          </h1>
          <p
            data-testid="vault-storage-caption"
            className={`text-xs font-mono-tabular mt-0.5 ${
              durabilitySummary.mode === 'memory_fallback'
                ? 'text-[#81520C]'
                : 'text-[#465155]'
            }`}
          >
            {storageCaption}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {audits.length > 1 && <button
            type="button"
            onClick={() => {
              if (audits.length >= 2) {
                setCompareA(audits[1].id);
                setCompareB(audits[0].id);
              }
              setComparePickerOpen((v) => !v);
            }}
            className="px-3.5 py-2 rounded-[4px] bg-[#FFFFFF] hover:bg-[#EBEDEB] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <GitCompare className="w-3.5 h-3.5 text-[#276748]" />
            Compare reports
          </button>}

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.decksurgeon.json,application/json"
            className="hidden"
            onChange={handleImportFile}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3.5 py-2 rounded-[4px] bg-[#1F2629] hover:bg-[#354348] text-[#F4F4F1] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            Import report
          </button>
        </div>
      </section>

      {importError && (
        <div
          role="alert"
          className="bg-[#A93124]/12 border border-[#A93124]/35 rounded-[4px] p-3 flex items-start justify-between gap-2.5 text-xs text-[#A93124]"
        >
          <span>{importError}</span>
          <button
            type="button"
            onClick={() => setImportError(null)}
            aria-label="Dismiss import error"
            className="text-[#A93124] hover:text-[#26353A] shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Manual Compare Any 2 Picker */}
      {comparePickerOpen && audits.length >= 2 && (
        <section className="bg-[#FFFFFF] border border-[#276748]/40 rounded-[6px] p-4 flex flex-col md:flex-row items-stretch md:items-end gap-3">
          <div className="flex-1 space-y-1">
            <label
              htmlFor="compare-v1"
              className="block font-mono-tabular text-[10px] uppercase text-[#465155]"
            >
              Baseline Audit (v1)
            </label>
            <select
              id="compare-v1"
              value={compareA}
              onChange={(e) => setCompareA(e.target.value)}
              className="w-full bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] px-3 py-2 text-xs text-[#1F2629]"
            >
              {audits.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetTitle} ({a.compositeScore}/100)
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 space-y-1">
            <label
              htmlFor="compare-v2"
              className="block font-mono-tabular text-[10px] uppercase text-[#465155]"
            >
              Revision Audit (v2)
            </label>
            <select
              id="compare-v2"
              value={compareB}
              onChange={(e) => setCompareB(e.target.value)}
              className="w-full bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] px-3 py-2 text-xs text-[#1F2629]"
            >
              {audits.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetTitle} ({a.compositeScore}/100)
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handleLaunchManualCompare}
            className="px-4 py-2 rounded-[4px] bg-[#276748] text-[#F4F4F1] text-xs font-bold whitespace-nowrap"
          >
            Compare reports
          </button>
        </section>
      )}

      {/* Search & Filter Toolbar */}
      {audits.length > 0 && <section className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[#576266] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search reports…"
            aria-label="Search saved audits"
            className="w-full bg-[#F7F7F4] border border-[#D6D8D6] focus:border-[#324E5B] rounded-[4px] pl-9 pr-3 py-1.5 text-xs text-[#1F2629] placeholder:text-[#576266]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-0.5 bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px]">
            {(
              [
                ['all', 'All Types'],
                ['landing_page', 'Landing Pages'],
                ['pitch_deck', 'Pitch Decks'],
                ['raw_copy', 'Raw Copy'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTypeFilter(id)}
                className={`px-2.5 py-1 text-[11px] rounded-[3px] transition-colors ${
                  typeFilter === id
                    ? 'bg-[#DCE4E6] text-[#1F2629] font-semibold'
                    : 'text-[#465155] hover:text-[#1F2629]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center p-0.5 bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px]">
            {(
              [
                ['all', 'All Scores'],
                ['bleed', '< 50 Bleed'],
                ['friction', '50–74'],
                ['ready', '75+ Ready'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setScoreFilter(id)}
                className={`px-2.5 py-1 text-[11px] font-mono-tabular rounded-[3px] transition-colors ${
                  scoreFilter === id
                    ? 'bg-[#DCE4E6] text-[#1F2629] font-semibold'
                    : 'text-[#465155] hover:text-[#1F2629]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>}

      {/* Vault Records List */}
      {filteredAudits.length === 0 ? (
        <section className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[#1F2629]">
            {audits.length === 0
              ? 'No saved reports yet'
              : 'No audits match your active search or filters'}
          </p>
          <p className="text-xs text-[#465155]">
            {audits.length === 0
              ? 'Start an audit or open a sample to save your first report.'
              : 'Clear the filters to see all reports.'}
          </p>
          <button
            type="button"
            onClick={
              audits.length === 0
                ? onGoToIntake
                : () => {
                    setSearchQuery('');
                    setTypeFilter('all');
                    setScoreFilter('all');
                  }
            }
            className="px-4 py-2 rounded-[4px] bg-[#1F2629] text-[#F4F4F1] text-xs font-bold"
          >
            {audits.length === 0 ? 'New audit' : 'Reset Filters'}
          </button>
        </section>
      ) : (
        <section className="space-y-2.5">
          {filteredAudits.map((audit) => {
            const slide0 = audit.slides[0];
            const bleeds = audit.pins.filter((p) => p.severity === 'bleed').length;
            const parent = audit.parentAuditId
              ? audits.find((a) => a.id === audit.parentAuditId)
              : null;
            const isCurrent = audit.id === activeAuditId;

            return (
              <article
                key={audit.id}
                className={`bg-[#FFFFFF] border rounded-[6px] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                  isCurrent
                    ? 'border-[#324E5B]/60'
                    : 'border-[#D6D8D6] hover:border-[#ABB1B0]'
                }`}
              >
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                  {/* Thumbnail or Raw Copy Badge */}
                  {(() => {
                    const thumbSrc = audit.thumbnailDataUrl ?? slide0?.imageDataUrl ?? null;
                    return thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={audit.assetTitle}
                        referrerPolicy="no-referrer"
                        className="w-24 h-16 rounded-[4px] border border-[#D6D8D6] object-cover shrink-0 bg-white"
                      />
                    ) : (
                      <div className="w-24 h-16 rounded-[4px] border border-[#D6D8D6] bg-[#F7F7F4] p-2 shrink-0 flex flex-col justify-between">
                        <div className="flex items-center gap-1 text-[10px] font-mono-tabular text-[#324E5B]">
                          <FileText className="w-3 h-3" />
                          <span>RAW · {audit.slides.length}</span>
                        </div>
                        <p className="text-[9px] text-[#576266] line-clamp-2 leading-tight">
                          {slide0?.extractedText}
                        </p>
                      </div>
                    );
                  })()}

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#1F2629] truncate">
                        {audit.assetTitle}
                      </h2>
                      {audit.isDemo && (
                        <span className="font-mono-tabular text-[10px] text-[#324E5B] uppercase">
                          DEMO
                        </span>
                      )}
                      {sessionOnlyIdSet.has(audit.id) ? (
                        <span className="font-mono-tabular text-[10px] text-[#81520C] uppercase">
                          Session only
                        </span>
                      ) : pendingIdSet.has(audit.id) ? (
                        <span className="font-mono-tabular text-[10px] text-[#81520C] uppercase">
                          Saving…
                        </span>
                      ) : null}
                      {parent && (
                        <span className="font-mono-tabular text-[10px] text-[#276748]">
                          v2 of {parent.assetTitle}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#465155]">
                      <span className="font-mono-tabular text-[11px] uppercase">
                        {audit.assetType.replace('_', ' ')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-[11px]">
                        {audit.slides.length} slide(s)
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-[11px] text-[#A93124] font-semibold">
                        {bleeds} critical
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-[11px] text-[#576266]">
                        {new Date(audit.createdAt).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </span>
                    </div>


                  </div>
                </div>

                {/* Right Score + Action Controls */}
                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 shrink-0">
                  <div className="text-left lg:text-right mr-1">
                    <span
                      className="font-mono-tabular text-2xl font-bold block leading-none"
                      style={{ color: getScoreColor(audit.compositeScore) }}
                    >
                      {audit.compositeScore}
                      <span className="text-xs text-[#576266] font-normal">/100</span>
                    </span>
                    <span className="font-mono-tabular text-[10px] text-[#576266]">
                      {audit.verdictBand}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenAudit(audit)}
                      className="px-3 py-2 rounded-[4px] bg-[#EBEDEB] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] inline-flex items-center gap-1.5"
                    >
                      Open report
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>

                    {parent && (
                      <button
                        type="button"
                        onClick={() => onOpenDeltaCompare(parent.id, audit.id)}
                        className="px-3 py-2 rounded-[4px] bg-[#276748]/12 hover:bg-[#276748]/20 border border-[#276748]/40 text-xs font-semibold text-[#276748] inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <GitCompare className="w-3.5 h-3.5" />
                        View Delta vs v1
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenPrintReport(audit)}
                      aria-label={`Executive PDF Report for ${audit.assetTitle}`}
                      title="Executive PDF Report (White-Paper)"
                      className="p-2 rounded-[4px] border border-[#D6D8D6] hover:border-[#324E5B]/50 bg-[#F7F7F4] text-[#465155] hover:text-[#324E5B]"
                    >
                      <Printer className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        void onExportSnapshot(audit);
                      }}
                      aria-label={`Export ${audit.assetTitle} as JSON`}
                      title="Export .decksurgeon.json"
                      className="p-2 rounded-[4px] border border-[#D6D8D6] hover:border-[#ABB1B0] bg-[#F7F7F4] text-[#465155] hover:text-[#1F2629]"
                    >
                      <Download className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setPendingDelete(audit)}
                      aria-label={`Delete ${audit.assetTitle}`}
                      title="Delete audit"
                      className="p-2 rounded-[4px] border border-[#D6D8D6] hover:border-[#A93124]/50 bg-[#F7F7F4] text-[#465155] hover:text-[#A93124]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* 2-Step Delete Confirmation Modal */}
      {pendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Audit Deletion"
          className="fixed inset-0 z-50 bg-[#F4F4F1]/85 flex items-center justify-center p-4"
          onClick={() => setPendingDelete(null)}
        >
          <div
            className="max-w-md w-full bg-[#FFFFFF] border border-[#A93124]/45 rounded-[6px] p-5 space-y-4 shadow-[0_8px_24px_rgba(0,0,0,0.65)]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-[#1F2629]">
              Delete audit permanently?
            </h2>
            <p className="text-xs text-[#465155] leading-relaxed">
              This will permanently remove{' '}
              <span className="text-[#1F2629] font-semibold">
                {pendingDelete.assetTitle}
              </span>{' '}
              and all its pins, rewrites, and proof progress from your Vault. This cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-3.5 py-2 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-xs font-medium text-[#1F2629]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = pendingDelete.id;
                  setPendingDelete(null);
                  await onDeleteAudit(id);
                }}
                className="px-3.5 py-2 rounded-[4px] bg-[#A93124] hover:bg-[#DC2626] text-white text-xs font-bold"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

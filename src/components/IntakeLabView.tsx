import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronRight,

  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AnalysisDepth,
  AssetSlide,
  AssetType,
  AuditReport,
  PrimaryGoal,
} from '../types/audit';
import {
  ICP_QUICK_CHIPS,
  PRIMARY_GOALS,
  SECTION_LABEL_PRESETS,
} from '../config/appConfig';
import {
  MAX_AUDIT_PAYLOAD_BYTES,
  MAX_RAW_COPY_CHARS,
  splitRawCopyIntoSections,
} from '../utils/forensicLogic';
import { ReviewDesk } from './ReviewDesk';
import {
  MAX_PDF_PAGES,
  MAX_SCREENSHOTS,
  compressImageFileToSlide,
  ingestPdfFile,
  isSupportedImageFile,
} from '../utils/assetIngestion';

interface IntakeLabViewProps {
  isVisible: boolean;
  vaultAudits: AuditReport[];
  onLoadDemo: (demoId: 'demo-flowsync-v1' | 'demo-nexusgrid-v1', pinId?: string) => void;
  onStartLiveAudit: (
    params: {
      assetTitle: string;
      assetType: AssetType;
      targetIcp: string;
      primaryGoal: PrimaryGoal;
      analysisDepth: AnalysisDepth;
      parentAuditId: string | null;
      slides: AssetSlide[];
    },
    options?: { forceNew?: boolean }
  ) => Promise<void>;
  auditProgress: {
    active: boolean;
    phaseIndex: number; // 0..4
    elapsedMs: number;
    retrying: boolean;
    abortable: boolean;
    committing: boolean;
    statusDetail: string | null;
    error: string | null;
  };
  hasResumableOperation?: boolean;
  onRetryPendingAudit?: () => Promise<void>;
  onAbortAudit: () => void;
  onClearAuditError: () => void;
  onShowToast: (type: 'success' | 'warning' | 'error' | 'info', message: string) => void;
}

const PROCESSING_PHASES = [
  'Prepare slides',
  'Read visuals and copy',
  'Review from three perspectives',
  'Check findings and rewrites',
  'Save report',
];

export const IntakeLabView: React.FC<IntakeLabViewProps> = ({
  isVisible,
  vaultAudits,
  onLoadDemo,
  onStartLiveAudit,
  auditProgress,
  hasResumableOperation = false,
  onRetryPendingAudit,
  onAbortAudit,
  onClearAuditError,
  onShowToast,
}) => {
  const [sourceFormat, setSourceFormat] = useState<AssetType>('pitch_deck');

  // Asset state per mode
  const [pdfSlides, setPdfSlides] = useState<AssetSlide[]>([]);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);

  const [screenshotSlides, setScreenshotSlides] = useState<AssetSlide[]>([]);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgError, setImgError] = useState<string | null>(null);

  const [rawCopyText, setRawCopyText] = useState('');
  const [showSectionPreview, setShowSectionPreview] = useState(false);

  // Calibration state
  const [assetTitle, setAssetTitle] = useState('');
  const [targetIcp, setTargetIcp] = useState('');
  const [primaryGoal, setPrimaryGoal] = useState<PrimaryGoal>('book_demos');
  const [parentAuditId, setParentAuditId] = useState<string>('');
  const [analysisDepth, setAnalysisDepth] = useState<AnalysisDepth>('standard');

  const submitLockRef = useRef(false);
  const pdfAbortRef = useRef<AbortController | null>(null);
  const reservedScreenshotCountRef = useRef(0);
  const inFlightImgJobsRef = useRef(0);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);

  // Cancel any in-flight PDF rendering task if the user leaves Intake Lab
  useEffect(() => {
    return () => {
      pdfAbortRef.current?.abort();
      pdfAbortRef.current = null;
    };
  }, []);

  // Reset atomic double-click lock when progress finishes or errors
  useEffect(() => {
    if (!auditProgress.active) {
      submitLockRef.current = false;
    }
  }, [auditProgress.active]);

  // Global clipboard image paste support in Landing Page Screenshots mode
  useEffect(() => {
    if (!isVisible || sourceFormat !== 'landing_page') return;
    const handlePaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        await handleAddScreenshots(imageFiles);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVisible, sourceFormat, screenshotSlides.length]);

  const rawCopyParsed = useMemo(
    () => splitRawCopyIntoSections(rawCopyText),
    [rawCopyText]
  );

  // Active slides for the currently selected format
  const activeSlides: AssetSlide[] = useMemo(() => {
    if (sourceFormat === 'pitch_deck') return pdfSlides;
    if (sourceFormat === 'landing_page') return screenshotSlides;
    return rawCopyParsed.slides;
  }, [sourceFormat, pdfSlides, screenshotSlides, rawCopyParsed.slides]);

  const [briefPreference, setBriefPreference] = useState<boolean | null>(null);
  const briefExpanded = briefPreference ?? activeSlides.length > 0;

  const abortActivePdfRender = () => {
    if (pdfAbortRef.current) {
      pdfAbortRef.current.abort();
      pdfAbortRef.current = null;
    }
    setPdfBusy(null);
  };

  const handleCancelPdfRender = () => {
    abortActivePdfRender();
    onShowToast('info', 'PDF rendering cancelled.');
  };

  const handlePdfFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];

    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setPdfError('Please select a valid .pdf pitch deck file.');
      if (pdfInputRef.current) pdfInputRef.current.value = '';
      return;
    }

    // Cancel any previous in-flight PDF rendering task cleanly once replacement file passes type check
    abortActivePdfRender();

    const controller = new AbortController();
    pdfAbortRef.current = controller;

    setPdfError(null);
    setPdfNotice(null);
    setPdfBusy('Parsing PDF document...');

    try {
      const result = await ingestPdfFile(
        file,
        (curr, total) => {
          if (!controller.signal.aborted) {
            setPdfBusy(`Rendering slide ${curr} of ${total}...`);
          }
        },
        controller.signal
      );
      if (controller.signal.aborted) return;

      setPdfSlides(result.slides);
      if (!assetTitle.trim()) {
        setAssetTitle(file.name.replace(/\.pdf$/i, '').slice(0, 100));
      }
      if (sourceFormat === 'pitch_deck') {
        setPrimaryGoal('raise_capital');
      }
      const notices: string[] = [];
      if (result.truncated) {
        notices.push(
          `First ${MAX_PDF_PAGES} of ${result.totalPages} pages ingested for optimal analysis.`
        );
      }
      if (result.scannedSlideCount > 0) {
        notices.push(
          `Scanned/image-only content detected on ${result.scannedSlideCount} slide(s) — running full visual multimodal inspection.`
        );
      }
      setPdfNotice(notices.length > 0 ? notices.join(' ') : null);
      onShowToast('success', `Rendered ${result.slides.length} PDF slides cleanly.`);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to parse PDF file.';
      setPdfError(msg);
      onShowToast('error', msg);
    } finally {
      if (pdfAbortRef.current === controller) {
        pdfAbortRef.current = null;
        setPdfBusy(null);
      }
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    }
  };

  const handleAddScreenshots = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setImgError(null);
    const fileArr = Array.from(files);

    const rejectedNonImages = fileArr.filter((f) => !isSupportedImageFile(f));
    const validImages = fileArr.filter((f) => isSupportedImageFile(f));

    if (rejectedNonImages.length > 0) {
      const names = rejectedNonImages
        .slice(0, 3)
        .map((f) => `"${f.name}"`)
        .join(', ');
      const msg = `Rejected unsupported non-image file(s): ${names}. Only PNG, JPG, and WebP screenshots are accepted.`;
      setImgError(msg);
      onShowToast('warning', msg);
      if (validImages.length === 0) {
        if (imgInputRef.current) imgInputRef.current.value = '';
        return;
      }
    }

    // Atomically reserve slots synchronously BEFORE any await so concurrent drop/paste cannot exceed MAX_SCREENSHOTS
    const remainingSlots = Math.max(0, MAX_SCREENSHOTS - reservedScreenshotCountRef.current);
    if (remainingSlots <= 0) {
      const msg = `Maximum of ${MAX_SCREENSHOTS} screenshots reached. Remove one before adding another.`;
      setImgError(msg);
      onShowToast('warning', msg);
      if (imgInputRef.current) imgInputRef.current.value = '';
      return;
    }

    let toProcess = validImages;
    if (validImages.length > remainingSlots) {
      toProcess = validImages.slice(0, remainingSlots);
      onShowToast(
        'warning',
        `Accepted first ${remainingSlots} image(s) (maximum ${MAX_SCREENSHOTS} screenshots per audit).`
      );
    }

    const reservedBase = reservedScreenshotCountRef.current;
    reservedScreenshotCountRef.current += toProcess.length;
    inFlightImgJobsRef.current += 1;
    setImgBusy(true);

    try {
      const added: AssetSlide[] = [];
      const failedNames: string[] = [];
      for (let i = 0; i < toProcess.length; i++) {
        try {
          const slide = await compressImageFileToSlide(
            toProcess[i],
            reservedBase + added.length
          );
          added.push(slide);
        } catch (err) {
          // Release reserved slot on decode failure
          reservedScreenshotCountRef.current = Math.max(
            0,
            reservedScreenshotCountRef.current - 1
          );
          failedNames.push(
            err instanceof Error ? err.message : `Could not decode "${toProcess[i].name}".`
          );
        }
      }
      if (failedNames.length > 0) {
        setImgError(failedNames.join(' '));
        onShowToast('error', failedNames[0]);
      }
      if (added.length > 0) {
        setScreenshotSlides((prev) => {
          const combined = [...prev, ...added]
            .slice(0, MAX_SCREENSHOTS)
            .map((s, idx) => ({ ...s, index: idx }));
          return combined;
        });
        if (!assetTitle.trim() && toProcess[0]) {
          setAssetTitle(
            toProcess[0].name.replace(/\.(png|jpe?g|webp)$/i, '').slice(0, 100)
          );
        }
        onShowToast('success', `Added and optimized ${added.length} screenshot(s).`);
      }
    } finally {
      inFlightImgJobsRef.current = Math.max(0, inFlightImgJobsRef.current - 1);
      if (inFlightImgJobsRef.current === 0) {
        setImgBusy(false);
      }
      if (imgInputRef.current) imgInputRef.current.value = '';
    }
  };

  const handleRemovePdfSlide = (index: number) => {
    setPdfSlides((prev) =>
      prev.filter((_, i) => i !== index).map((s, idx) => ({ ...s, index: idx }))
    );
  };

  const handleRemoveScreenshot = (index: number) => {
    reservedScreenshotCountRef.current = Math.max(0, reservedScreenshotCountRef.current - 1);
    setScreenshotSlides((prev) =>
      prev.filter((_, i) => i !== index).map((s, idx) => ({ ...s, index: idx }))
    );
  };

  const handleMoveScreenshot = (index: number, direction: -1 | 1) => {
    setScreenshotSlides((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[target];
      copy[target] = temp;
      return copy.map((s, idx) => ({ ...s, index: idx }));
    });
  };

  const handleScreenshotLabelChange = (index: number, label: string) => {
    setScreenshotSlides((prev) =>
      prev.map((s, idx) => (idx === index ? { ...s, label } : s))
    );
  };

  const handleRawCopyChange = (val: string) => {
    setRawCopyText(val);
    if (!assetTitle.trim() && val.trim()) {
      const firstLine = val
        .trim()
        .split('\n')[0]
        .replace(/^#+\s*/, '')
        .trim();
      if (firstLine && firstLine.length >= 3) {
        setAssetTitle(firstLine.slice(0, 80));
      }
    }
  };

  const estimatedPayloadBytes = useMemo(() => {
    try {
      const serialized = JSON.stringify({
        assetTitle: assetTitle.trim(),
        assetType: sourceFormat,
        targetIcp: targetIcp.trim(),
        primaryGoal,
        analysisDepth,
        parentAuditId: parentAuditId || null,
        slides: activeSlides,
      });
      return new TextEncoder().encode(serialized).length;
    } catch {
      return 0;
    }
  }, [
    assetTitle,
    sourceFormat,
    targetIcp,
    primaryGoal,
    analysisDepth,
    parentAuditId,
    activeSlides,
  ]);

  const validationReason = useMemo(() => {
    if (sourceFormat === 'pitch_deck' && pdfBusy) {
      return 'Wait for PDF slide rendering to finish before starting.';
    }
    if (sourceFormat === 'landing_page' && imgBusy) {
      return 'Wait for screenshot optimization to finish before starting.';
    }
    if (activeSlides.length === 0) {
      if (sourceFormat === 'pitch_deck') return 'Choose a PDF to start.';
      if (sourceFormat === 'landing_page') return 'Add a screenshot to continue.';
      return 'Add your text to continue.';
    }
    const emptySlide = activeSlides.find(
      (s) => !s.imageDataUrl && s.extractedText.trim().length === 0
    );
    if (emptySlide) {
      return `Slide ${emptySlide.index + 1} has neither an image nor text. Remove it before submitting.`;
    }
    if (estimatedPayloadBytes > MAX_AUDIT_PAYLOAD_BYTES) {
      const mb = (estimatedPayloadBytes / (1024 * 1024)).toFixed(1);
      return `Combined slide payload (${mb} MB) exceeds the 18 MB upload limit. Remove a few slides before submitting.`;
    }
    if (!assetTitle.trim()) return 'Give your report a name.';
    if (!targetIcp.trim()) return 'Add your intended audience.';
    return null;
  }, [
    activeSlides,
    assetTitle,
    targetIcp,
    sourceFormat,
    pdfBusy,
    imgBusy,
    estimatedPayloadBytes,
  ]);

  const handleSubmit = async (
    e?: React.FormEvent,
    depthOverride?: AnalysisDepth,
    forceNew = false
  ) => {
    e?.preventDefault();
    if (validationReason || submitLockRef.current || auditProgress.active) return;
    submitLockRef.current = true;
    const effectiveDepth = depthOverride ?? analysisDepth;
    if (depthOverride && depthOverride !== analysisDepth) {
      setAnalysisDepth(depthOverride);
    }
    try {
      await onStartLiveAudit(
        {
          assetTitle: assetTitle.trim(),
          assetType: sourceFormat,
          targetIcp: targetIcp.trim(),
          primaryGoal,
          analysisDepth: effectiveDepth,
          parentAuditId: parentAuditId || null,
          slides: activeSlides,
        },
        { forceNew }
      );
    } finally {
      submitLockRef.current = false;
    }
  };

  return (
    <main className="ds-intake">
      {/* Operating-Room Live Progress HUD (or Error Retry) */}
      {(auditProgress.active || auditProgress.error) && (
        <section
          aria-label="Forensic Teardown Progress"
          className={`bg-[#FFFFFF] border rounded-[6px] p-5 space-y-4 ${
            auditProgress.error ? 'border-[#A93124]/50' : 'border-[#324E5B]/40'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#D6D8D6] pb-3.5">
            <div className="flex items-center gap-2.5">
              {auditProgress.error ? (
                <AlertCircle className="w-5 h-5 text-[#A93124] shrink-0" />
              ) : (
                <Loader2 className="w-5 h-5 text-[#324E5B] animate-spin shrink-0" />
              )}
              <div>
                <h2 className="text-sm font-semibold text-[#1F2629]">
                  {auditProgress.error
                    ? 'Forensic Teardown Interrupted'
                    : auditProgress.committing
                      ? 'Teardown Complete — Saving Report to Audit Vault'
                      : 'Operating Theatre Active — Multimodal Audit Running'}
                </h2>
                <p className="text-xs text-[#465155]">
                  {assetTitle} · {activeSlides.length} slide(s) · {analysisDepth === 'deep_forensic' ? 'Deep Forensic' : 'Standard'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono-tabular text-sm font-bold text-[#1F2629] px-2.5 py-1 rounded-[4px] bg-[#F7F7F4] border border-[#D6D8D6]">
                {(auditProgress.elapsedMs / 1000).toFixed(2)}s
              </span>
              {auditProgress.active && (
                <button
                  type="button"
                  disabled={!auditProgress.abortable}
                  aria-disabled={!auditProgress.abortable}
                  onClick={onAbortAudit}
                  data-testid="abort-audit-btn"
                  title={
                    auditProgress.abortable
                      ? 'Cancel teardown before completion'
                      : 'Teardown already finished — saving report to Audit Vault'
                  }
                  className={`px-3 py-1.5 rounded-[4px] border text-xs font-semibold transition-colors whitespace-nowrap ${
                    auditProgress.abortable
                      ? 'border-[#A93124]/50 bg-[#A93124]/10 text-[#A93124] hover:bg-[#A93124]/20 cursor-pointer'
                      : 'border-[#324E5B]/35 bg-[#324E5B]/10 text-[#324E5B] opacity-75 cursor-not-allowed'
                  }`}
                >
                  {auditProgress.abortable ? 'Abort (Esc)' : 'Saving to Vault…'}
                </button>
              )}
            </div>
          </div>

          {auditProgress.error ? (
            <div className="space-y-3" role="alert">
              <div className="bg-[#A93124]/10 border border-[#A93124]/35 rounded-[4px] p-3 text-xs text-[#1F2629] space-y-1">
                <p>{auditProgress.error}</p>
                {hasResumableOperation && (
                  <p className="text-[11px] text-[#465155]">
                    Retry Now resumes this exact operation without spending another credit. Choose Start New Analysis only if you want a separate run.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  data-testid="retry-audit-btn"
                  onClick={() => {
                    if (hasResumableOperation && onRetryPendingAudit) {
                      void onRetryPendingAudit();
                    } else {
                      onClearAuditError();
                      void handleSubmit();
                    }
                  }}
                  className="px-4 py-2 rounded-[4px] bg-[#1F2629] text-[#F4F4F1] text-xs font-semibold hover:bg-[#354348] inline-flex items-center gap-1.5 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {hasResumableOperation ? 'Retry Now' : 'Start New Analysis'}
                </button>
                {hasResumableOperation && (
                  <button
                    type="button"
                    data-testid="start-new-analysis-btn"
                    onClick={() => {
                      onClearAuditError();
                      void handleSubmit(undefined, undefined, true);
                    }}
                    className="px-4 py-2 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-[#1F2629] text-xs font-semibold hover:bg-[#DCE4E6] inline-flex items-center gap-1.5 transition-colors"
                  >
                    Start New Analysis
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClearAuditError();
                    void handleSubmit(undefined, 'standard', true);
                  }}
                  className="px-4 py-2 rounded-[4px] bg-[#324E5B]/14 border border-[#324E5B]/45 text-[#324E5B] hover:bg-[#324E5B]/22 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  Retry in Standard Mode
                </button>
                <button
                  type="button"
                  onClick={onClearAuditError}
                  className="px-4 py-2 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-[#1F2629] text-xs font-medium hover:bg-[#DCE4E6] transition-colors"
                >
                  Edit Inputs
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {auditProgress.statusDetail && (
                <div
                  role="status"
                  className="bg-[#81520C]/12 border border-[#81520C]/40 rounded-[4px] px-3 py-2 flex items-center gap-2 text-xs text-[#81520C] font-mono-tabular"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{auditProgress.statusDetail}</span>
                </div>
              )}
              <ol className="space-y-2">
                {PROCESSING_PHASES.map((phase, idx) => {
                  const isDone = idx < auditProgress.phaseIndex;
                  const isCurrent = idx === auditProgress.phaseIndex;
                  return (
                    <li
                      key={phase}
                      className={`flex items-center gap-3 px-3 py-2 rounded-[4px] text-xs font-mono-tabular ${
                        isCurrent
                          ? 'bg-[#DCE4E6] text-[#1F2629] border border-[#ABB1B0]'
                          : isDone
                            ? 'text-[#276748]'
                            : 'text-[#576266]'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-4 h-4 text-[#276748] shrink-0" />
                      ) : isCurrent ? (
                        <Loader2 className="w-4 h-4 text-[#324E5B] animate-spin shrink-0" />
                      ) : (
                        <span className="w-4 h-4 inline-flex items-center justify-center text-[#576266]">
                          ·
                        </span>
                      )}
                      <span>{phase}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </section>
      )}

      <div className="ds-workspace">
      <form onSubmit={handleSubmit} className="ds-form">
        <header className="desk-intake-head">
          <h1>New audit</h1>
          <p>Add your deck or copy to get findings, rewrites and a proof checklist.</p>
        </header>
        <section className="ds-source space-y-3">
          <h2>Source</h2>
          {/* 3-Tab Source Format Switcher */}
          <div
            role="tablist"
            aria-label="Asset source format"
            onKeyDown={event => {
              const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'));
              const index = tabs.indexOf(document.activeElement as HTMLButtonElement);
              if (index < 0) return;
              const targets: Record<string, number> = {
                ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
                Home: 0, End: tabs.length - 1,
              };
              if (!(event.key in targets)) return;
              event.preventDefault();
              const tab = tabs[targets[event.key]];
              tab.focus();
              tab.click();
            }}
            className="ds-formats"
          >
            {[
              {
                id: 'pitch_deck' as AssetType,
                label: 'PDF deck',
                shortLabel: 'PDF deck',
                icon: Layers,
              },
              {
                id: 'landing_page' as AssetType,
                label: 'Screenshots',
                shortLabel: 'Images',
                icon: ImageIcon,
              },
              {
                id: 'raw_copy' as AssetType,
                label: 'Raw copy',
                shortLabel: 'Raw copy',
                icon: FileText,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = sourceFormat === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  id={`format-${tab.id}`} aria-controls="source-panel" role="tab"
                  aria-selected={active} tabIndex={active ? 0 : -1}
                  data-sound="select" onClick={() => setSourceFormat(tab.id)}
                  className={`ds-format px-2 py-2 rounded-[3px] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#DCE4E6] text-[#1F2629] border border-[#ABB1B0]'
                      : 'text-[#465155] hover:text-[#1F2629]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div role="tabpanel" id="source-panel" aria-labelledby={`format-${sourceFormat}`}>
          {/* Mode A: Pitch Deck PDF */}
          {sourceFormat === 'pitch_deck' && (
            <div className="space-y-3">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handlePdfFiles(e.dataTransfer.files);
                }}
                className="ds-drop"
              >
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => handlePdfFiles(e.target.files)}
                />
                <Upload className="w-6 h-6 text-[#465155] mx-auto mb-2" />
                <p className="text-sm font-medium text-[#1F2629]">
                  {pdfBusy ? pdfBusy : 'Drop a PDF here'}
                </p>
                <p className="text-xs text-[#576266] mt-1">
                  25 MB max · first {MAX_PDF_PAGES} slides
                </p>
                <div className="mt-3.5 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => pdfInputRef.current?.click()}
                    className="px-4 py-2 rounded-[4px] bg-[#EBEDEB] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] transition-colors"
                  >
                    {pdfBusy ? 'Replace PDF' : 'Choose PDF'}
                  </button>
                  {pdfBusy && (
                    <button
                      type="button"
                      onClick={handleCancelPdfRender}
                      className="px-3 py-2 rounded-[4px] border border-[#A93124]/50 bg-[#A93124]/10 text-[#A93124] hover:bg-[#A93124]/20 text-xs font-semibold transition-colors"
                    >
                      Cancel Render
                    </button>
                  )}
                </div>
              </div>

              {pdfError && (
                <div
                  role="alert"
                  className="bg-[#A93124]/12 border border-[#A93124]/35 rounded-[4px] p-3 flex items-start gap-2 text-xs text-[#1F2629]"
                >
                  <AlertCircle className="w-4 h-4 text-[#A93124] shrink-0 mt-0.5" />
                  <span>{pdfError}</span>
                </div>
              )}

              {pdfNotice && (
                <div
                  role="status"
                  className="bg-[#81520C]/12 border border-[#81520C]/35 rounded-[4px] p-3 flex items-start gap-2 text-xs text-[#1F2629]"
                >
                  <AlertTriangle className="w-4 h-4 text-[#81520C] shrink-0 mt-0.5" />
                  <span>{pdfNotice}</span>
                </div>
              )}

              {pdfSlides.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#465155]">
                    <span className="font-mono-tabular">
                      {pdfSlides.length} SLIDES READY
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPdfSlides([]);
                        setPdfNotice(null);
                      }}
                      className="text-[#465155] hover:text-[#A93124] text-xs transition-colors"
                    >
                      Clear All
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-[300px] overflow-y-auto pr-1">
                    {pdfSlides.map((slide, idx) => (
                      <div
                        key={`${slide.label}-${idx}`}
                        className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] overflow-hidden flex flex-col"
                      >
                        {slide.imageDataUrl && (
                          <img
                            src={slide.imageDataUrl}
                            alt={slide.label}
                            referrerPolicy="no-referrer"
                            className="w-full h-24 object-cover bg-white block"
                          />
                        )}
                        <div className="px-2 py-1.5 border-t border-[#D6D8D6] flex items-center justify-between gap-1 text-[11px] font-mono-tabular text-[#465155]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[#1F2629] font-semibold">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="text-[#576266]">{slide.wordCount}w</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemovePdfSlide(idx)}
                            aria-label={`Remove ${slide.label}`}
                            className="w-5 h-5 rounded-[3px] border border-[#D6D8D6] bg-[#FFFFFF] text-[#465155] hover:border-[#A93124] hover:bg-[#A93124]/15 hover:text-[#A93124] inline-flex items-center justify-center shrink-0 transition-colors"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mode B: Landing Page Screenshots */}
          {sourceFormat === 'landing_page' && (
            <div className="space-y-3">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleAddScreenshots(e.dataTransfer.files);
                }}
                className="ds-drop"
              >
                <input
                  ref={imgInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => handleAddScreenshots(e.target.files)}
                />
                <ImageIcon className="w-6 h-6 text-[#465155] mx-auto mb-2" />
                <p className="text-sm font-medium text-[#1F2629]">
                  {imgBusy
                    ? 'Compressing screenshots...'
                    : 'Drop or paste images'}
                </p>
                <p className="text-xs text-[#576266] mt-1">
                  Up to 12 images · PNG, JPG or WebP.
                </p>
                <button
                  type="button"
                  disabled={imgBusy}
                  onClick={() => imgInputRef.current?.click()}
                  className="mt-3.5 px-4 py-2 rounded-[4px] bg-[#EBEDEB] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] transition-colors disabled:opacity-45"
                >
                  Add Screenshots
                </button>
              </div>

              {imgError && (
                <div
                  role="alert"
                  className="bg-[#A93124]/12 border border-[#A93124]/35 rounded-[4px] p-3 flex items-start justify-between gap-2 text-xs text-[#1F2629]"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-[#A93124] shrink-0 mt-0.5" />
                    <span>{imgError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImgError(null)}
                    aria-label="Dismiss screenshot error"
                    className="text-[#465155] hover:text-[#1F2629] shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {screenshotSlides.length > 0 && (
                <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                  {screenshotSlides.map((slide, idx) => (
                    <div
                      key={idx}
                      className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-2.5 flex items-center gap-3"
                    >
                      {slide.imageDataUrl && (
                        <img
                          src={slide.imageDataUrl}
                          alt={slide.label}
                          referrerPolicy="no-referrer"
                          className="w-20 h-14 object-cover rounded-[3px] border border-[#D6D8D6] shrink-0 bg-white"
                        />
                      )}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tabular text-[11px] text-[#576266]">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <input
                            type="text"
                            value={slide.label}
                            onChange={(e) =>
                              handleScreenshotLabelChange(idx, e.target.value)
                            }
                            aria-label={`Section label for image ${idx + 1}`}
                            className="flex-1 bg-[#FFFFFF] border border-[#D6D8D6] focus:border-[#324E5B] rounded-[3px] px-2 py-1 text-xs text-[#1F2629]"
                          />
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {SECTION_LABEL_PRESETS.slice(0, 5).map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => handleScreenshotLabelChange(idx, preset)}
                              className="text-[10px] px-1.5 py-0.5 rounded-[3px] bg-[#FFFFFF] border border-[#D6D8D6] text-[#465155] hover:text-[#1F2629] hover:border-[#ABB1B0]"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveScreenshot(idx, -1)}
                          aria-label={`Move ${slide.label} up`}
                          className="p-1.5 rounded-[3px] border border-[#D6D8D6] text-[#465155] hover:text-[#1F2629] disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === screenshotSlides.length - 1}
                          onClick={() => handleMoveScreenshot(idx, 1)}
                          aria-label={`Move ${slide.label} down`}
                          className="p-1.5 rounded-[3px] border border-[#D6D8D6] text-[#465155] hover:text-[#1F2629] disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveScreenshot(idx)}
                          aria-label={`Remove ${slide.label}`}
                          className="p-1.5 rounded-[3px] border border-[#D6D8D6] text-[#465155] hover:text-[#A93124]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Mode C: Raw Copy / Markdown Paste */}
          {sourceFormat === 'raw_copy' && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="raw-copy-editor"
                  className="block text-xs font-medium text-[#465155] mb-1.5"
                >
                  Page or pitch text
                </label>
                <textarea
                  id="raw-copy-editor"
                  value={rawCopyText}
                  onChange={(e) => handleRawCopyChange(e.target.value)}
                  placeholder="Paste your text here. Use headings to separate sections."
                  rows={6}
                  className="w-full bg-[#F7F7F4] border border-[#D6D8D6] focus:border-[#324E5B] rounded-[4px] p-3 font-mono-tabular text-xs text-[#1F2629] placeholder:text-[#576266] resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-mono-tabular text-[#465155]">
                  <span>
                    Detected {rawCopyParsed.slides.length} section(s)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{rawCopyParsed.totalWords} words</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {rawCopyText.length.toLocaleString()}/{MAX_RAW_COPY_CHARS.toLocaleString()} chars
                  </span>
                </div>

                {rawCopyParsed.slides.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSectionPreview((v) => !v)}
                    className="text-[#324E5B] hover:underline text-xs font-medium"
                  >
                    {showSectionPreview ? 'Hide sections' : 'Preview sections'}
                  </button>
                )}
              </div>

              {(rawCopyParsed.truncatedChars || rawCopyParsed.truncatedSections) && (
                <div className="bg-[#81520C]/12 border border-[#81520C]/35 rounded-[4px] p-2.5 text-xs text-[#81520C]">
                  {rawCopyParsed.truncatedChars
                    ? `Input exceeded ${MAX_RAW_COPY_CHARS.toLocaleString()} character cap and was cleanly truncated. `
                    : ''}
                  {rawCopyParsed.truncatedSections
                    ? 'Capped to first 12 logical sections.'
                    : ''}
                </div>
              )}

              {showSectionPreview && rawCopyParsed.slides.length > 0 && (
                <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] divide-y divide-[#D6D8D6] max-h-[200px] overflow-y-auto">
                  {rawCopyParsed.slides.map((s) => (
                    <div
                      key={s.index}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <span className="font-mono-tabular text-[#1F2629] truncate">
                        {String(s.index + 1).padStart(2, '0')}. {s.label}
                      </span>
                      <span className="font-mono-tabular text-[#576266] shrink-0">
                        {s.wordCount} words
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          </div>
        </section>

        <section className="ds-brief">
          <h2><button className="desk-brief-toggle" type="button" aria-expanded={briefExpanded} aria-controls="audit-brief-fields"
              onClick={() => setBriefPreference(!briefExpanded)}>Audit brief <ChevronRight size={15}/></button></h2>
          <div id="audit-brief-fields" hidden={!briefExpanded}>
          <div className="ds-fields">
            <label htmlFor="asset-title-input">Report name
              <input id="asset-title-input" value={assetTitle} onChange={e => setAssetTitle(e.target.value)}
                maxLength={120} placeholder="e.g. Seed pitch" required />
            </label>
            <label htmlFor="target-icp-input">Who is it for?
              <input id="target-icp-input" value={targetIcp} onChange={e => setTargetIcp(e.target.value)}
                list="buyer-suggestions" maxLength={200} placeholder="e.g. Seed investors" required />
              <datalist id="buyer-suggestions">{ICP_QUICK_CHIPS.map(chip => <option key={chip} value={chip}/>)}</datalist>
            </label>
          </div>
          <label className="ds-goal">What should they do?
            <select value={primaryGoal} onChange={e => setPrimaryGoal(e.target.value as PrimaryGoal)}>
              {PRIMARY_GOALS.map(goal => <option key={goal.id} value={goal.id}>{goal.label}</option>)}
            </select>
          </label>
          <details className="ds-options">
          <summary>More options</summary>
          {/* Optional v2 Re-Audit Parent Selector */}
          <div className="space-y-1">
            <label
              htmlFor="parent-audit-select"
              className="block text-xs font-medium text-[#465155]"
            >
              Compare with an earlier report
            </label>
            <select
              id="parent-audit-select"
              value={parentAuditId}
              onChange={(e) => setParentAuditId(e.target.value)}
              className="w-full bg-[#F7F7F4] border border-[#D6D8D6] focus:border-[#324E5B] rounded-[4px] px-3 py-1.5 text-xs text-[#1F2629]"
            >
              <option value="">No earlier report</option>
              {vaultAudits.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetTitle} ({a.compositeScore}/100 ·{' '}
                  {new Date(a.createdAt).toLocaleDateString()})
                </option>
              ))}
            </select>
          </div>

          {/* Analysis Depth Toggle */}
          <div className="space-y-1">
            <span className="block text-xs font-medium text-[#465155]">
              Analysis Depth
            </span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px]">
              <button
                type="button"
                onClick={() => setAnalysisDepth('standard')}
                className={`py-1.5 px-2.5 rounded-[3px] text-xs font-medium transition-colors ${
                  analysisDepth === 'standard'
                    ? 'bg-[#DCE4E6] text-[#1F2629] border border-[#ABB1B0]'
                    : 'text-[#465155] hover:text-[#1F2629]'
                }`}
              >
                Standard <span className="font-mono-tabular text-[10px] text-[#576266]">(8–14 Pins)</span>
              </button>
              <button
                type="button"
                onClick={() => setAnalysisDepth('deep_forensic')}
                className={`py-1.5 px-2.5 rounded-[3px] text-xs font-medium transition-colors ${
                  analysisDepth === 'deep_forensic'
                    ? 'bg-[#DCE4E6] text-[#1F2629] border border-[#ABB1B0]'
                    : 'text-[#465155] hover:text-[#1F2629]'
                }`}
              >
                Deep Forensic <span className="font-mono-tabular text-[10px] text-[#576266]">(14–24 Pins)</span>
              </button>
            </div>
          </div>

          </details>
          </div>
          {/* Submit the live audit */}
          {activeSlides.length > 0 && <div className="ds-submit-row">
            <button
              type="submit"
              disabled={Boolean(validationReason) || auditProgress.active}
              className="ds-submit" aria-describedby={validationReason ? "audit-validation" : undefined}
            >
              {auditProgress.active ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Auditing…
                </>
              ) : (
                <>
                  Run audit
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
            {validationReason && <p id="audit-validation">{validationReason}{!briefExpanded && (!assetTitle.trim() || !targetIcp.trim()) && (
              <button type="button" className="desk-enter-brief" onClick={() => {
                setBriefPreference(true);
                requestAnimationFrame(() => document.getElementById(assetTitle.trim() ? 'target-icp-input' : 'asset-title-input')?.focus());
              }}>Fill in brief</button>
            )}</p>}
          </div>}
        </section>
      </form>
      <ReviewDesk slides={activeSlides} title={assetTitle} onOpenSample={onLoadDemo}/>
      </div>
    </main>
  );
};

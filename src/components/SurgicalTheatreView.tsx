import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  GitCompare,
  Printer,
  Timer,
} from 'lucide-react';
import type {
  AuditReport,
  PersonaId,
  PinSeverity,
  SurgicalPin,
} from '../types/audit';
import {
  PERSONA_META,
  SEVERITY_META,
  getScoreColor,
  getVerdictBandStyle,
} from '../config/appConfig';
import {
  buildRawCopySegments,
  getTooltipPlacement,
  resolveDisplayPinPositions,
} from '../utils/forensicLogic';
import {
  copyTextToClipboard,
  downloadMarkdownPlaybook,
  downloadPortableSnapshot,
} from '../utils/exportHelpers';

interface SurgicalTheatreViewProps {
  report: AuditReport;
  activeSlideIndex: number;
  onChangeSlide: (index: number) => void;
  selectedPinId: string | null;
  onSelectPin: (pinId: string | null) => void;
  onSelectPinAndSlide: (pinId: string, slideIndex: number) => void;
  personaFilter: PersonaId | null;
  onChangePersonaFilter: (persona: PersonaId | null) => void;
  severityFilter: PinSeverity | 'all';
  onChangeSeverityFilter: (severity: PinSeverity | 'all') => void;
  onOpenBlinkTest: () => void;
  onJumpToRewrite: (blockId: string) => void;
  onOpenDeltaCompare: (parentId: string, childId: string) => void;
  onPrintPdf: () => void;
  onShowToast: (type: 'success' | 'warning' | 'error' | 'info', message: string) => void;
}

type ZoomMode = 'fit' | '100' | '125' | '150';
type ReaderScale = 'S' | 'M' | 'L';

export const SurgicalTheatreView: React.FC<SurgicalTheatreViewProps> = ({
  report,
  activeSlideIndex,
  onChangeSlide,
  selectedPinId,
  onSelectPin,
  onSelectPinAndSlide,
  personaFilter,
  onChangePersonaFilter,
  severityFilter,
  onChangeSeverityFilter,
  onOpenBlinkTest,
  onJumpToRewrite,
  onOpenDeltaCompare,
  onPrintPdf,
  onShowToast,
}) => {
  const [colorBy, setColorBy] = useState<'persona' | 'severity'>('severity');
  const [hidePins, setHidePins] = useState(false);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [readerScale, setReaderScale] = useState<ReaderScale>('M');
  const [inspectorScope, setInspectorScope] = useState<'slide' | 'all'>('slide');
  const [expandedPersonaDetail, setExpandedPersonaDetail] = useState<PersonaId | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [copiedPinId, setCopiedPinId] = useState<string | null>(null);
  const [tooltipStyles, setTooltipStyles] = useState<Record<string, React.CSSProperties>>({});
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [focusedPinId, setFocusedPinId] = useState<string | null>(null);
  const [renderedImageBox, setRenderedImageBox] = useState<{
    width: number;
    height: number;
    pinDiameterPx: number;
  }>({
    width: 0,
    height: 0,
    pinDiameterPx: typeof window !== 'undefined' && window.innerWidth < 640 ? 30 : 26,
  });

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const stageRef = useRef<HTMLDivElement>(null);
  const slideImgRef = useRef<HTMLImageElement | null>(null);
  const pinWrapperRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const tooltipRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const activeTooltipPinId = hoveredPinId ?? focusedPinId;

  const safeSlideIndex = Math.max(0, Math.min(activeSlideIndex, report.slides.length - 1));
  const currentSlide = report.slides[safeSlideIndex];

  const measureSlideImageBox = useCallback(() => {
    const imgEl = slideImgRef.current;
    const pinDiameterPx =
      typeof window !== 'undefined' && window.innerWidth < 640 ? 30 : 26;
    if (!imgEl) {
      setRenderedImageBox((prev) =>
        prev.width === 0 && prev.height === 0 && prev.pinDiameterPx === pinDiameterPx
          ? prev
          : { width: 0, height: 0, pinDiameterPx }
      );
      return;
    }
    const rect = imgEl.getBoundingClientRect();
    const width = Math.round(rect.width * 10) / 10;
    const height = Math.round(rect.height * 10) / 10;
    setRenderedImageBox((prev) =>
      Math.abs(prev.width - width) < 0.5 &&
      Math.abs(prev.height - height) < 0.5 &&
      prev.pinDiameterPx === pinDiameterPx
        ? prev
        : { width, height, pinDiameterPx }
    );
  }, []);

  // Recompute rendered slide image bounds on slide change, zoom change, element resize, and window resize
  useEffect(() => {
    measureSlideImageBox();
    const rafId =
      typeof window !== 'undefined'
        ? window.requestAnimationFrame(() => measureSlideImageBox())
        : 0;
    const imgEl = slideImgRef.current;
    let observer: ResizeObserver | null = null;
    if (imgEl && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measureSlideImageBox());
      observer.observe(imgEl);
    }
    window.addEventListener('resize', measureSlideImageBox);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', measureSlideImageBox);
    };
  }, [measureSlideImageBox, safeSlideIndex, zoomMode, currentSlide?.imageDataUrl]);

  // Close export menu on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [exportMenuOpen]);

  const lastSelection = useRef(selectedPinId);
  const revealFinding = (id: string) => {
    const card = cardRefs.current[id];
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
  };

  useEffect(() => {
    if (selectedPinId && lastSelection.current !== selectedPinId) revealFinding(selectedPinId);
    lastSelection.current = selectedPinId;
  }, [selectedPinId]);

  const severityCounts = useMemo(() => {
    return {
      bleed: report.pins.filter((p) => p.severity === 'bleed').length,
      clot: report.pins.filter((p) => p.severity === 'clot').length,
      clean: report.pins.filter((p) => p.severity === 'clean').length,
    };
  }, [report.pins]);

  // All pins on the active slide (used for filter-invariant anti-clustering positions)
  const allSlidePins = useMemo(
    () => report.pins.filter((pin) => pin.slideIndex === safeSlideIndex),
    [report.pins, safeSlideIndex]
  );

  // Compute deterministic display offsets against ALL pins on this slide in rendered CSS pixels
  // so toggling filters never shifts pins and narrow viewports never stack pin centers.
  const allPositionedSlidePins = useMemo(
    () =>
      resolveDisplayPinPositions(allSlidePins, {
        minDistancePct: 4.5,
        imageWidthPx: renderedImageBox.width,
        imageHeightPx: renderedImageBox.height,
        pinDiameterPx: renderedImageBox.pinDiameterPx,
        selectedScale: 1.22,
        gapPx: 4,
      }),
    [allSlidePins, renderedImageBox]
  );

  // Canvas pins strictly for the currently active slide (filtered by persona & severity)
  const positionedSlidePins = useMemo(() => {
    return allPositionedSlidePins.filter(({ pin }) => {
      if (personaFilter && pin.persona !== personaFilter) return false;
      if (severityFilter !== 'all' && pin.severity !== severityFilter) return false;
      return true;
    });
  }, [allPositionedSlidePins, personaFilter, severityFilter]);

  const slideVisiblePins = useMemo(
    () => positionedSlidePins.map((p) => p.pin),
    [positionedSlidePins]
  );

  // Inspector drawer pins (respecting scope + persona + severity)
  const inspectorPins = useMemo(() => {
    return report.pins.filter((pin) => {
      if (inspectorScope === 'slide' && pin.slideIndex !== safeSlideIndex) return false;
      if (personaFilter && pin.persona !== personaFilter) return false;
      if (severityFilter !== 'all' && pin.severity !== severityFilter) return false;
      return true;
    });
  }, [report.pins, inspectorScope, safeSlideIndex, personaFilter, severityFilter]);

  // Raw Copy segments for current slide when no image exists
  const rawCopyModel = useMemo(() => {
    if (currentSlide?.imageDataUrl) return null;
    return buildRawCopySegments(currentSlide?.extractedText ?? '', slideVisiblePins);
  }, [currentSlide, slideVisiblePins]);

  const getPinColor = (pin: SurgicalPin): string => {
    if (colorBy === 'persona') return PERSONA_META[pin.persona].color;
    return SEVERITY_META[pin.severity].color;
  };

  const getTooltipPositionClasses = (x: number, y: number): string => {
    const placement = getTooltipPlacement(x, y);
    const vertical =
      placement.vertical === 'below'
        ? 'top-[calc(100%+12px)]'
        : 'bottom-[calc(100%+12px)]';
    const horizontal =
      placement.horizontal === 'left'
        ? 'right-0'
        : placement.horizontal === 'right'
          ? 'left-0'
          : 'left-1/2 -translate-x-1/2';
    return `${vertical} ${horizontal}`;
  };

  /**
   * Measures the pin's live position and real tooltip dimensions against both the
   * visible scrollport and viewport so hover/focus tooltips never clip off-screen
   * during zoom, pan, resize, or mobile layouts.
   */
  const measureTooltipPlacement = useCallback(
    (pinId: string) => {
      const pinWrapper = pinWrapperRefs.current[pinId];
      if (!pinWrapper || typeof window === 'undefined') return;
      const pinRect = pinWrapper.getBoundingClientRect();
      const tooltipEl = tooltipRefs.current[pinId];
      const stageRect =
        zoomMode !== 'fit' && stageRef.current
          ? stageRef.current.getBoundingClientRect()
          : null;

      const pad = 8;
      const clipLeft = stageRect ? Math.max(pad, stageRect.left + pad) : pad;
      const clipRight = stageRect
        ? Math.min(window.innerWidth - pad, stageRect.right - pad)
        : window.innerWidth - pad;
      const clipTop = stageRect ? Math.max(pad, stageRect.top + pad) : pad;
      const clipBottom = stageRect
        ? Math.min(window.innerHeight - pad, stageRect.bottom - pad)
        : window.innerHeight - pad;

      const availWidth = Math.max(140, clipRight - clipLeft);
      const tooltipWidth = Math.min(240, availWidth);
      const measuredHeight =
        tooltipEl && tooltipEl.offsetHeight > 0 ? tooltipEl.offsetHeight : 88;
      const gap = 16;

      const pinCenterX = pinRect.left;
      const pinCenterY = pinRect.top;

      const desiredLeftScreen = Math.max(
        clipLeft,
        Math.min(clipRight - tooltipWidth, pinCenterX - tooltipWidth / 2)
      );
      const offsetLeftPx = Math.round(desiredLeftScreen - pinCenterX);

      const aboveTop = pinCenterY - gap - measuredHeight;
      const belowTop = pinCenterY + gap;
      const fitsAbove = aboveTop >= clipTop;
      const fitsBelow = belowTop + measuredHeight <= clipBottom;

      let chosenTopScreen: number;
      if (fitsAbove) {
        chosenTopScreen = aboveTop;
      } else if (fitsBelow) {
        chosenTopScreen = belowTop;
      } else {
        const spaceAbove = pinCenterY - clipTop;
        const spaceBelow = clipBottom - pinCenterY;
        const preferred = spaceBelow >= spaceAbove ? belowTop : aboveTop;
        chosenTopScreen = Math.max(
          clipTop,
          Math.min(Math.max(clipTop, clipBottom - measuredHeight), preferred)
        );
      }

      const offsetTopPx = Math.round(chosenTopScreen - pinCenterY);

      const nextStyle: React.CSSProperties = {
        width: `${Math.round(tooltipWidth)}px`,
        left: `${offsetLeftPx}px`,
        right: 'auto',
        top: `${offsetTopPx}px`,
        bottom: 'auto',
        transform: 'none',
      };

      setTooltipStyles((prev) => {
        const cur = prev[pinId];
        if (
          cur &&
          cur.width === nextStyle.width &&
          cur.left === nextStyle.left &&
          cur.top === nextStyle.top
        ) {
          return prev;
        }
        return { ...prev, [pinId]: nextStyle };
      });
    },
    [zoomMode]
  );

  // Re-measure active tooltip on layout changes, zoom changes, slide changes, pan/scroll, and resize
  useLayoutEffect(() => {
    if (!activeTooltipPinId) return;
    measureTooltipPlacement(activeTooltipPinId);
    const rafId = window.requestAnimationFrame(() => {
      measureTooltipPlacement(activeTooltipPinId);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeTooltipPinId, zoomMode, safeSlideIndex, positionedSlidePins, measureTooltipPlacement]);

  useEffect(() => {
    if (!activeTooltipPinId) return;
    const recompute = () => measureTooltipPlacement(activeTooltipPinId);
    const stageEl = stageRef.current;
    stageEl?.addEventListener('scroll', recompute, { passive: true });
    window.addEventListener('resize', recompute, { passive: true });
    window.addEventListener('scroll', recompute, { passive: true });
    return () => {
      stageEl?.removeEventListener('scroll', recompute);
      window.removeEventListener('resize', recompute);
      window.removeEventListener('scroll', recompute);
    };
  }, [activeTooltipPinId, measureTooltipPlacement]);

  const handleSelectPinFromCanvas = (pin: SurgicalPin) => {
    if (selectedPinId === pin.id) revealFinding(pin.id);
    onSelectPinAndSlide(pin.id, pin.slideIndex);
  };

  const handleSelectPinFromInspector = (pin: SurgicalPin) => {
    onSelectPinAndSlide(pin.id, pin.slideIndex);
  };

  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyFix = async (pin: SurgicalPin) => {
    const ok = await copyTextToClipboard(pin.surgicalFix);
    if (ok) {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      setCopiedPinId(pin.id);
      onShowToast('success', `Copied surgical fix for ${pin.id}.`);
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedPinId((curr) => (curr === pin.id ? null : curr));
      }, 1800);
    } else {
      onShowToast('error', 'Clipboard write failed.');
    }
  };

  const findLinkedRewrite = (pin: SurgicalPin) => {
    return report.rewrites.find((r) => r.linkedPinId === pin.id) ?? null;
  };

  const bandStyle = getVerdictBandStyle(report.verdictBand);
  const isRawCopyMode = !currentSlide?.imageDataUrl;

  const zoomWidthClass =
    zoomMode === '100'
      ? 'w-full'
      : zoomMode === '125'
        ? 'w-[125%]'
        : zoomMode === '150'
          ? 'w-[150%]'
          : '';

  const readerSizeClass =
    readerScale === 'S'
      ? 'text-[13px] leading-relaxed'
      : readerScale === 'L'
        ? 'text-[17px] leading-loose'
        : 'text-[15px] leading-relaxed';

  return (
    <main className="ds-report-view max-w-[1600px] mx-auto px-3 sm:px-5 py-4 space-y-3">
      {/* Zone A1: Top Telemetry Header */}
      <section className="desk-findings-head">
        <div><h1>{report.assetTitle}</h1>
          <div className="desk-result-line">
            <span data-testid="composite-score" aria-label={`Overall score: ${report.compositeScore} out of 100`}><strong>{report.compositeScore}</strong>/100</span>
            <span title={report.verdictBand} style={{color: bandStyle.color}}>{report.verdictBand.toLowerCase()}</span>
            <span>{severityCounts.bleed} critical · {severityCounts.clot} friction · {severityCounts.clean} strengths</span>
          </div>
        </div>
        {/* Right Action Cluster */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {report.parentAuditId && (
            <button
              type="button"
              onClick={() => onOpenDeltaCompare(report.parentAuditId!, report.id)}
              className="px-3 py-2 rounded-[4px] bg-[#276748]/12 border border-[#276748]/35 text-[#276748] hover:bg-[#276748]/20 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <GitCompare className="w-3.5 h-3.5" />
              View Delta vs v1
            </button>
          )}

          <button
            type="button"
            onClick={onOpenBlinkTest}
            className="px-3 py-2 rounded-[4px] bg-[#944355]/12 border border-[#944355]/45 text-[#944355] hover:bg-[#944355]/20 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Timer className="w-3.5 h-3.5" />
            Five-second test
            <kbd className="hidden sm:inline font-mono-tabular text-[10px] px-1 py-0.5 rounded-[2px] bg-[#F4F4F1]/60 border border-[#944355]/35">
              B
            </kbd>
          </button>

          {/* Export Dropdown */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              aria-expanded={exportMenuOpen}
              className="px-3 py-2 rounded-[4px] bg-[#EBEDEB] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-[#1F2629] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export
              <ChevronDown className="w-3.5 h-3.5 text-[#465155]" />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] bg-[#FFFFFF] border border-[#ABB1B0] rounded-[6px] shadow-[0_8px_24px_rgba(0,0,0,0.65)] py-1 z-50"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onPrintPdf();
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-[#EBEDEB] flex items-center gap-2.5 text-[#1F2629]"
                >
                  <Printer className="w-4 h-4 text-[#324E5B] shrink-0" />
                  <div>
                    <p className="font-semibold">Executive PDF Report</p>
                    <p className="text-[11px] text-[#576266]">
                      White-paper layout with pinned slides
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    downloadMarkdownPlaybook(report);
                    onShowToast('success', 'Downloaded Markdown Playbook (.md).');
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-[#EBEDEB] flex items-center gap-2.5 text-[#1F2629]"
                >
                  <FileText className="w-4 h-4 text-[#276748] shrink-0" />
                  <div>
                    <p className="font-semibold">Download Markdown (.md)</p>
                    <p className="text-[11px] text-[#576266]">
                      Full playbook for Notion / Linear
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    downloadPortableSnapshot(report);
                    onShowToast('success', 'Exported portable snapshot (.decksurgeon.json).');
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-[#EBEDEB] flex items-center gap-2.5 text-[#1F2629]"
                >
                  <Download className="w-4 h-4 text-[#665081] shrink-0" />
                  <div>
                    <p className="font-semibold">Export Snapshot (.decksurgeon.json)</p>
                    <p className="text-[11px] text-[#576266]">
                      Shareable lossless interactive archive
                    </p>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      <details className="ds-reviewers">
        <summary>Reviewer scores{personaFilter ? ' · ' + PERSONA_META[personaFilter].shortLabel : ''}</summary>
      <section
        aria-label="Persona Scorecards"
        className="grid grid-cols-1 md:grid-cols-3 gap-3"
      >
        {(['cfo', 'visitor', 'copywriter'] as PersonaId[]).map((pid) => {
          const meta = PERSONA_META[pid];
          const data = report.personas[pid];
          const isSelected = personaFilter === pid;
          const isDimmed = personaFilter !== null && !isSelected;
          const pinCount = report.pins.filter((p) => p.persona === pid).length;
          const isDetailOpen = expandedPersonaDetail === pid;

          return (
            <div
              key={pid}
              className={`bg-[#FFFFFF] border rounded-[6px] transition-all overflow-hidden ${
                isSelected
                  ? 'border-[#ABB1B0] ring-1'
                  : 'border-[#D6D8D6] hover:border-[#ABB1B0]'
              } ${isDimmed ? 'opacity-55' : 'opacity-100'}`}
              style={
                isSelected
                  ? {
                      borderTopWidth: '2px',
                      borderTopColor: meta.color,
                      boxShadow: `0 0 0 1px ${meta.tintBorder}`,
                    }
                  : undefined
              }
            >
              <div className="p-3 flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onChangePersonaFilter(isSelected ? null : pid)
                  }
                  aria-pressed={isSelected}
                  className="flex-1 text-left min-w-0 space-y-1"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-semibold text-[#1F2629] truncate">
                      {meta.name}
                    </span>
                    <span className="font-mono-tabular text-[10px] text-[#576266] shrink-0">
                      [{meta.shortcutKey}] · {pinCount} pins
                    </span>
                    {data.incomplete && (
                      <span
                        title="This persona was omitted in a partial AI response and calibrated conservatively."
                        className="font-mono-tabular text-[10px] font-bold px-1.5 py-0.5 rounded-[3px] bg-[#81520C]/15 border border-[#81520C]/40 text-[#81520C] shrink-0"
                      >
                        PARTIAL
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#465155] line-clamp-1">
                    {data.headlineVerdict}
                  </p>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onChangePersonaFilter(isSelected ? null : pid)
                    }
                    className="font-mono-tabular text-[22px] leading-none font-bold"
                    style={{ color: meta.color }}
                    aria-label={`Filter by ${meta.name}, score ${data.score}`}
                  >
                    {data.score}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPersonaDetail(isDetailOpen ? null : pid)
                    }
                    aria-expanded={isDetailOpen}
                    aria-label={`Toggle ${meta.name} dealbreaker and deductions`}
                    className="p-1.5 rounded-[4px] border border-[#D6D8D6] hover:border-[#ABB1B0] text-[#465155] hover:text-[#1F2629]"
                  >
                    {isDetailOpen ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {isDetailOpen && (
                <div className="px-3 pb-3 pt-2 border-t border-[#D6D8D6] bg-[#F7F7F4] space-y-2 text-xs">
                  <div>
                    <p className="font-mono-tabular text-[10px] font-semibold uppercase text-[#A93124]">
                      Biggest Dealbreaker
                    </p>
                    <p className="text-[#1F2629] mt-0.5">{data.biggestDealbreaker}</p>
                  </div>
                  <div>
                    <p className="font-mono-tabular text-[10px] font-semibold uppercase text-[#276748]">
                      Top Win
                    </p>
                    <p className="text-[#465155] mt-0.5">{data.topWin}</p>
                  </div>
                  {data.deductions.length > 0 && (
                    <div>
                      <p className="font-mono-tabular text-[10px] font-semibold uppercase text-[#576266] mb-1">
                        Point Deduction Ledger (Start 100)
                      </p>
                      <ul className="space-y-1">
                        {data.deductions.map((d, i) => (
                          <li
                            key={i}
                            className="flex items-start justify-between gap-2 text-[11px]"
                          >
                            <span className="text-[#465155]">{d.rule}</span>
                            <span className="font-mono-tabular font-semibold text-[#A93124] shrink-0">
                              -{d.pointsDeducted}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {data.hardCapApplied && data.hardCapReason && (
                    <div className="bg-[#A93124]/10 border border-[#A93124]/30 rounded-[4px] px-2.5 py-1.5 text-[11px] text-[#933E37]">
                      <span className="font-mono-tabular font-bold text-[#A93124] mr-1">
                        HARD CAP ≤{data.hardCapApplied}:
                      </span>
                      <span>{data.hardCapReason}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>

      </details>

      {/* Main Split Workstation: Center Canvas + Right Inspector Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Zone B: Center Slide/Screenshot Viewport + Bottom Filmstrip */}
        <section className="lg:col-span-7 xl:col-span-8 min-w-0 bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] flex flex-col">
          {/* Viewport Toolbar */}
          <div className="min-h-[42px] px-3 py-1.5 border-b border-[#D6D8D6] bg-[#F7F7F4] rounded-t-[6px] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 text-xs min-w-0">
              {report.slides.length > 1 && (
                <div className="inline-flex items-center gap-1 shrink-0 mr-0.5">
                  <button
                    type="button"
                    disabled={safeSlideIndex <= 0}
                    onClick={() => onChangeSlide(Math.max(0, safeSlideIndex - 1))}
                    aria-label="Previous slide"
                    className="w-6 h-6 rounded-[3px] border border-[#D6D8D6] bg-[#FFFFFF] hover:bg-[#EBEDEB] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629] disabled:opacity-35"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={safeSlideIndex >= report.slides.length - 1}
                    onClick={() =>
                      onChangeSlide(
                        Math.min(report.slides.length - 1, safeSlideIndex + 1)
                      )
                    }
                    aria-label="Next slide"
                    className="w-6 h-6 rounded-[3px] border border-[#D6D8D6] bg-[#FFFFFF] hover:bg-[#EBEDEB] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629] disabled:opacity-35"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <span className="font-mono-tabular font-bold text-[#1F2629] shrink-0">
                {isRawCopyMode ? 'SECTION' : 'SLIDE'}{' '}
                {String(safeSlideIndex + 1).padStart(2, '0')}/
                {String(report.slides.length).padStart(2, '0')}
              </span>
              <span className="text-[#ABB1B0]" aria-hidden="true">
                ·
              </span>
              <span className="text-[#465155] truncate">
                {currentSlide?.label}
              </span>
            </div>

            {/* Zoom or Raw Copy Scale Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {isRawCopyMode ? (
                <div
                  role="group"
                  aria-label="Reader text size"
                  className="inline-flex items-center p-0.5 bg-[#FFFFFF] border border-[#D6D8D6] rounded-[4px]"
                >
                  {(['S', 'M', 'L'] as ReaderScale[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setReaderScale(sz)}
                      className={`px-2 py-1 text-[11px] font-mono-tabular rounded-[3px] transition-colors ${
                        readerScale === sz
                          ? 'bg-[#DCE4E6] text-[#1F2629] font-semibold'
                          : 'text-[#465155] hover:text-[#1F2629]'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              ) : (
                <div
                  role="group"
                  aria-label="Viewport zoom"
                  className="inline-flex items-center p-0.5 bg-[#FFFFFF] border border-[#D6D8D6] rounded-[4px]"
                >
                  {(['fit', '100', '125', '150'] as ZoomMode[]).map((zm) => (
                    <button
                      key={zm}
                      type="button"
                      onClick={() => setZoomMode(zm)}
                      className={`px-2 py-1 text-[11px] font-mono-tabular rounded-[3px] transition-colors ${
                        zoomMode === zm
                          ? 'bg-[#DCE4E6] text-[#1F2629] font-semibold'
                          : 'text-[#465155] hover:text-[#1F2629]'
                      }`}
                    >
                      {zm === 'fit' ? 'Fit' : `${zm}%`}
                    </button>
                  ))}
                </div>
              )}

              {/* Color Pins By: Persona | Severity */}
              <div
                role="group"
                aria-label="Color pins by"
                className="inline-flex items-center p-0.5 bg-[#FFFFFF] border border-[#D6D8D6] rounded-[4px]"
              >
                <span className="hidden sm:inline px-1.5 font-mono-tabular text-[10px] text-[#576266] uppercase">
                  Color:
                </span>
                <button
                  type="button"
                  onClick={() => setColorBy('persona')}
                  aria-pressed={colorBy === 'persona'}
                  className={`px-2 py-1 text-[11px] rounded-[3px] transition-colors ${
                    colorBy === 'persona'
                      ? 'bg-[#DCE4E6] text-[#1F2629] font-semibold'
                      : 'text-[#465155] hover:text-[#1F2629]'
                  }`}
                >
                  Persona
                </button>
                <button
                  type="button"
                  onClick={() => setColorBy('severity')}
                  aria-pressed={colorBy === 'severity'}
                  className={`px-2 py-1 text-[11px] rounded-[3px] transition-colors ${
                    colorBy === 'severity'
                      ? 'bg-[#DCE4E6] text-[#1F2629] font-semibold'
                      : 'text-[#465155] hover:text-[#1F2629]'
                  }`}
                >
                  Severity
                </button>
              </div>

              {/* Hide Pins (Clean View) */}
              <button
                type="button"
                onClick={() => setHidePins((v) => !v)}
                aria-pressed={hidePins}
                title="Hide Pins (Clean View)"
                className={`px-2.5 py-1 rounded-[4px] border text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                  hidePins
                    ? 'bg-[#DCE4E6] border-[#324E5B] text-[#1F2629]'
                    : 'bg-[#FFFFFF] border-[#D6D8D6] text-[#465155] hover:text-[#1F2629]'
                }`}
              >
                {hidePins ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
                <span>{hidePins ? 'Show Pins' : 'Hide Pins'}</span>
              </button>
            </div>
          </div>

          {/* Interactive Stage */}
          {isRawCopyMode ? (
            /* First-Class Raw Copy Structured Document Reader with Numbered Margin Pins */
            <div
              data-testid="raw-copy-reader"
              className="min-h-[380px] sm:min-h-[440px] max-h-[64vh] overflow-y-auto bg-[#F4F4F1] p-4 sm:p-5 space-y-4"
            >
              {/* Section Pin Anchor Rail for abstract/unmatched pins */}
              {!hidePins && rawCopyModel && rawCopyModel.unmatchedPins.length > 0 && (
                <div className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[4px] p-3 space-y-2">
                  <p className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#465155]">
                    Section-Level Structural Findings (No Direct Substring Match)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {rawCopyModel.unmatchedPins.map((pin) => {
                      const col = getPinColor(pin);
                      const active = selectedPinId === pin.id;
                      const pinNum = pin.id.replace(/^PIN-0?/i, '');
                      return (
                        <button
                          key={pin.id}
                          type="button"
                          data-sound="select" onClick={() => handleSelectPinFromCanvas(pin)}
                          className={`px-2 py-1 rounded-[3px] border text-xs font-mono-tabular inline-flex items-center gap-1.5 transition-colors ${
                            active ? 'ring-1 ring-[#1F2629]' : ''
                          }`}
                          style={{
                            borderColor: col,
                            backgroundColor: `${col}20`,
                            color: '#1F2629',
                          }}
                        >
                          <span
                            className="w-4 h-4 rounded-full font-bold text-[10px] text-[#F4F4F1] inline-flex items-center justify-center"
                            style={{ backgroundColor: col }}
                          >
                            {pinNum}
                          </span>
                          <span className="font-sans text-[11px]">{pin.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Structured Document Sheet + Clickable Numbered Margin Pin Gutter */}
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_56px] gap-3 items-start">
                <article className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] overflow-hidden">
                  {/* Document Section Header Divider */}
                  <div className="px-4 sm:px-6 py-2.5 bg-[#F7F7F4] border-b border-[#D6D8D6] flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#1F2629] truncate">
                      {String(safeSlideIndex + 1).padStart(2, '0')} · {currentSlide?.label}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#576266] shrink-0">
                      {currentSlide?.wordCount ?? 0} WORDS · {slideVisiblePins.length} PINS
                    </span>
                  </div>

                  {/* Document Body with Inline Highlights */}
                  <div className="p-4 sm:p-6 divide-y divide-[#D6D8D6]/60">
                    <div
                      className={`${readerSizeClass} text-[#1F2629] whitespace-pre-wrap break-words`}
                    >
                      {hidePins || !rawCopyModel ? (
                        currentSlide?.extractedText
                      ) : (
                        rawCopyModel.segments.map((seg, i) => {
                          if (!seg.pin) {
                            return <React.Fragment key={i}>{seg.text}</React.Fragment>;
                          }
                          const col = getPinColor(seg.pin);
                          const isSel = selectedPinId === seg.pin.id;
                          const pinNum = seg.pin.id.replace(/^PIN-0?/i, '');
                          return (
                            <mark
                              key={i}
                              data-sound="select" onClick={() => handleSelectPinFromCanvas(seg.pin!)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  handleSelectPinFromCanvas(seg.pin!);
                                }
                              }}
                              data-testid={`raw-highlight-${seg.pin.id}`}
                              className="inline rounded-[3px] px-1 py-0.5 mx-0.5 border cursor-pointer transition-colors text-[#1F2629]"
                              style={{
                                backgroundColor: isSel ? `${col}38` : `${col}20`,
                                borderColor: isSel ? '#1F2629' : `${col}75`,
                              }}
                            >
                              <span>{seg.text}</span>
                              <span
                                className="ml-1.5 font-mono-tabular text-[10px] font-bold px-1.5 py-0.2 rounded-full text-[#F4F4F1] align-middle inline-block"
                                style={{ backgroundColor: col }}
                                aria-label={`Inspect ${seg.pin.id}: ${seg.pin.title}`}
                              >
                                {pinNum}
                              </span>
                            </mark>
                          );
                        })
                      )}
                    </div>
                  </div>
                </article>

                {/* Numbered Margin Pin Rail (2-Way Synced with Inspector) */}
                {!hidePins && (
                  <div
                    aria-label="Numbered margin pins"
                    data-testid="raw-copy-margin-rail"
                    className="flex flex-wrap sm:flex-col items-center gap-2 py-1.5 sm:py-2 px-1.5 bg-[#F7F7F4] border border-[#D6D8D6] rounded-[6px]"
                  >
                    <span className="font-mono-tabular text-[9px] uppercase text-[#576266] tracking-wider">
                      PINS
                    </span>
                    {slideVisiblePins.length === 0 ? (
                      <span className="font-mono-tabular text-[10px] text-[#576266]">
                        —
                      </span>
                    ) : (
                      slideVisiblePins.map((pin) => {
                        const col = getPinColor(pin);
                        const isSel = selectedPinId === pin.id;
                        const pinNum = pin.id.replace(/^PIN-0?/i, '');
                        return (
                          <button
                            key={pin.id}
                            type="button"
                            data-sound="select" onClick={() => handleSelectPinFromCanvas(pin)}
                            aria-label={`${pin.id}: ${pin.title}`}
                            aria-pressed={isSel}
                            title={`${pin.id}: ${pin.title}`}
                            data-testid={`margin-pin-${pin.id}`}
                            className={`w-[28px] h-[28px] rounded-full font-mono-tabular text-[11px] font-bold text-[#F4F4F1] inline-flex items-center justify-center border-2 border-[#F4F4F1] transition-transform cursor-pointer ${
                              isSel ? 'scale-[1.18]' : 'hover:scale-110'
                            }`}
                            style={{
                              backgroundColor: col,
                              boxShadow: isSel
                                ? '0 0 0 2.5px #1F2629'
                                : '0 2px 5px rgba(0,0,0,0.45)',
                            }}
                          >
                            {pinNum}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Zero-Drift Shrink-Wrapped Visual Coordinate Canvas */
            <div
              ref={stageRef}
              className={`relative bg-[#F4F4F1] min-h-[210px] sm:min-h-[440px] max-h-[64vh] ${
                zoomMode === 'fit'
                  ? 'flex items-center justify-center p-2 sm:p-5 overflow-visible'
                  : 'overflow-auto [scrollbar-gutter:stable] p-3 sm:p-4'
              }`}
              data-testid="theatre-canvas-stage"
            >
              {/* Shrink-wrapped Coordinate Frame: exact rendered pixel dimensions of <img>, zero letterbox drift */}
              <div
                className={`relative leading-none select-none rounded-[4px] ring-1 ring-[#D6D8D6] ${
                  zoomMode === 'fit'
                    ? 'inline-flex w-fit h-fit max-w-full max-h-full'
                    : `block ${zoomWidthClass}`
                }`}
                data-testid="coordinate-frame"
              >
                <img
                  ref={slideImgRef}
                  src={currentSlide.imageDataUrl!}
                  alt={`${report.assetTitle} — ${currentSlide.label}`}
                  referrerPolicy="no-referrer"
                  onLoad={measureSlideImageBox}
                  className={
                    zoomMode === 'fit'
                      ? 'block max-w-full max-h-[58vh] w-auto h-auto rounded-[3px]'
                      : 'block w-full h-auto rounded-[3px]'
                  }
                />

                {/* Drift-Proof Normalized Pin Overlay Layer */}
                {!hidePins && (
                  <div
                    className="absolute inset-0 overflow-visible"
                    aria-label="Surgical pin overlay"
                  >
                    {/* Subtle SVG leader lines & canonical anchor dots for anti-clustered nudged pins */}
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 w-full h-full z-10"
                    >
                      {positionedSlidePins
                        .filter((item) => item.wasNudged)
                        .map(({ pin, displayX, displayY }) => {
                          const col = getPinColor(pin);
                          return (
                            <g key={`leader-${pin.id}`}>
                              <line
                                x1={pin.x}
                                y1={pin.y}
                                x2={displayX}
                                y2={displayY}
                                stroke={col}
                                strokeWidth="0.35"
                                strokeOpacity="0.85"
                                strokeDasharray="0.9 0.7"
                              />
                              <circle
                                cx={pin.x}
                                cy={pin.y}
                                r="0.65"
                                fill={col}
                                stroke="#F4F4F1"
                                strokeWidth="0.2"
                              />
                            </g>
                          );
                        })}
                    </svg>

                    {positionedSlidePins.map(({ pin, displayX, displayY }) => {
                      const col = getPinColor(pin);
                      const isSel = selectedPinId === pin.id;
                      const pinNum = pin.id.replace(/^PIN-0?/i, '');
                      const tooltipPos = getTooltipPositionClasses(displayX, displayY);
                      const measuredStyle = tooltipStyles[pin.id];

                      return (
                        <div
                          key={pin.id}
                          ref={(el) => {
                            pinWrapperRefs.current[pin.id] = el;
                          }}
                          onMouseEnter={() => {
                            setHoveredPinId(pin.id);
                            measureTooltipPlacement(pin.id);
                          }}
                          onMouseLeave={() => {
                            setHoveredPinId((curr) => (curr === pin.id ? null : curr));
                          }}
                          onFocus={() => {
                            setFocusedPinId(pin.id);
                            measureTooltipPlacement(pin.id);
                          }}
                          onBlur={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              setFocusedPinId((curr) => (curr === pin.id ? null : curr));
                            }
                          }}
                          className="absolute group hover:z-[35] focus-within:z-[35]"
                          style={{
                            left: `${displayX}%`,
                            top: `${displayY}%`,
                            zIndex: isSel ? 30 : 20,
                          }}
                        >
                          {/* Subtle crimson radar pulse ONLY on BLEED pins */}
                          {pin.severity === 'bleed' && (
                            <span
                              aria-hidden="true"
                              className="pin-bleed-pulse pointer-events-none absolute top-0 left-0 w-[28px] h-[28px] rounded-full border-2 border-[#A93124]"
                            />
                          )}

                          <button
                            type="button"
                            data-sound="select" onClick={() => handleSelectPinFromCanvas(pin)}
                            aria-label={`${pin.id}: ${pin.title} (${pin.severity}, ${PERSONA_META[pin.persona].shortLabel})`}
                            aria-pressed={isSel}
                            data-testid={`canvas-pin-${pin.id}`}
                            className={`relative -translate-x-1/2 -translate-y-1/2 w-[30px] h-[30px] sm:w-[26px] sm:h-[26px] rounded-full font-mono-tabular text-[11px] font-bold text-[#F4F4F1] inline-flex items-center justify-center border-2 border-[#F4F4F1] transition-transform cursor-pointer ${
                              isSel ? 'scale-[1.22]' : 'hover:scale-110'
                            }`}
                            style={{
                              backgroundColor: col,
                              boxShadow: isSel
                                ? '0 0 0 3px #1F2629'
                                : '0 2px 6px rgba(0,0,0,0.55)',
                            }}
                          >
                            {pinNum}
                          </button>

                          {/* Measured Scrollport + Viewport Clamped Hover Tooltip */}
                          <div
                            ref={(el) => {
                              tooltipRefs.current[pin.id] = el;
                            }}
                            data-testid={`pin-tooltip-${pin.id}`}
                            style={measuredStyle}
                            className={`pin-hover-tooltip pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-100 absolute ${
                              measuredStyle ? '' : `${tooltipPos} w-[min(240px,82vw)]`
                            } bg-[#FFFFFF] border border-[#ABB1B0] rounded-[4px] p-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.65)] z-50 text-left`}
                          >
                            <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px]">
                              <span className="font-bold text-[#1F2629]">
                                {pin.id}
                              </span>
                              <span
                                className="font-bold uppercase"
                                style={{ color: SEVERITY_META[pin.severity].color }}
                              >
                                {pin.severity}
                              </span>
                              <span
                                style={{ color: PERSONA_META[pin.persona].color }}
                              >
                                {PERSONA_META[pin.persona].code}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-[#1F2629] mt-1 leading-snug">
                              {pin.title}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Bottom Multi-Slide Filmstrip */}
          <div className="border-t border-[#D6D8D6] bg-[#F7F7F4] px-3 py-2 flex items-center gap-2">
            <button
              type="button"
              disabled={safeSlideIndex === 0}
              onClick={() => onChangeSlide(safeSlideIndex - 1)}
              aria-label="Previous slide"
              className="w-8 h-14 rounded-[4px] border border-[#D6D8D6] hover:border-[#ABB1B0] bg-[#FFFFFF] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629] disabled:opacity-30 shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex-1 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
              {report.slides.map((slide) => {
                const isCurrent = slide.index === safeSlideIndex;
                const slideBleeds = report.pins.filter(
                  (p) => p.slideIndex === slide.index && p.severity === 'bleed'
                ).length;

                return (
                  <button
                    key={slide.index}
                    type="button"
                    onClick={() => onChangeSlide(slide.index)}
                    aria-current={isCurrent ? 'true' : undefined}
                    className={`relative w-[132px] h-[64px] rounded-[4px] border overflow-hidden shrink-0 text-left transition-colors ${
                      isCurrent
                        ? 'border-[#1F2629] bg-[#DCE4E6]'
                        : 'border-[#D6D8D6] bg-[#FFFFFF] hover:border-[#ABB1B0]'
                    }`}
                  >
                    {slide.imageDataUrl ? (
                      <img
                        src={slide.imageDataUrl}
                        alt={slide.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover opacity-85"
                      />
                    ) : (
                      <div className="w-full h-full p-2 flex flex-col justify-center bg-[#F7F7F4]">
                        <p className="text-[10px] text-[#465155] line-clamp-2 leading-tight">
                          {slide.extractedText}
                        </p>
                      </div>
                    )}

                    <div className="absolute inset-x-0 bottom-0 px-1.5 py-0.5 bg-[#F4F4F1]/88 flex items-center justify-between gap-1">
                      <span className="font-mono-tabular text-[10px] text-[#1F2629] truncate">
                        {String(slide.index + 1).padStart(2, '0')} · {slide.label}
                      </span>
                      <span
                        className={`font-mono-tabular text-[10px] font-bold px-1 rounded-[2px] shrink-0 ${
                          slideBleeds > 0
                            ? 'bg-[#A93124] text-[#F4F4F1]'
                            : 'bg-[#D6D8D6] text-[#465155]'
                        }`}
                        title={`${slideBleeds} critical bleed(s) on slide`}
                      >
                        {slideBleeds}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={safeSlideIndex >= report.slides.length - 1}
              onClick={() => onChangeSlide(safeSlideIndex + 1)}
              aria-label="Next slide"
              className="w-8 h-14 rounded-[4px] border border-[#D6D8D6] hover:border-[#ABB1B0] bg-[#FFFFFF] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629] disabled:opacity-30 shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </section>

        {/* Zone C: Right-Hand Surgical Inspector Drawer */}
        <aside
          aria-label="Surgical Diagnosis Inspector"
          className="lg:col-span-5 xl:col-span-4 bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] flex flex-col lg:max-h-[calc(64vh+110px)]"
        >
          <h2 className="ds-inspector-title">Findings <span>{inspectorPins.length}</span></h2>
          {/* Inspector Filter Header */}
          <details className="desk-inspector-filters">
            <summary>Filter findings{severityFilter !== 'all' || personaFilter || inspectorScope === 'all' ? ' · active' : ''}</summary>
          <div className="p-3 border-b border-[#D6D8D6] bg-[#F7F7F4] space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Pin scope"
                className="inline-flex items-center p-0.5 bg-[#FFFFFF] border border-[#D6D8D6] rounded-[4px]"
              >
                <button
                  type="button"
                  onClick={() => setInspectorScope('slide')}
                  className={`px-2.5 py-1 text-xs rounded-[3px] font-medium transition-colors ${
                    inspectorScope === 'slide'
                      ? 'bg-[#DCE4E6] text-[#1F2629]'
                      : 'text-[#465155] hover:text-[#1F2629]'
                  }`}
                >
                  This Slide ({report.pins.filter((p) => p.slideIndex === safeSlideIndex).length})
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorScope('all')}
                  className={`px-2.5 py-1 text-xs rounded-[3px] font-medium transition-colors ${
                    inspectorScope === 'all'
                      ? 'bg-[#DCE4E6] text-[#1F2629]'
                      : 'text-[#465155] hover:text-[#1F2629]'
                  }`}
                >
                  All Slides ({report.pins.length})
                </button>
              </div>

              {personaFilter && (
                <button
                  type="button"
                  onClick={() => onChangePersonaFilter(null)}
                  className="font-mono-tabular text-[11px] px-2 py-1 rounded-[3px] border text-[#1F2629] inline-flex items-center gap-1"
                  style={{
                    borderColor: PERSONA_META[personaFilter].tintBorder,
                    backgroundColor: PERSONA_META[personaFilter].tintBg,
                  }}
                >
                  <span>{PERSONA_META[personaFilter].code}</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>

            {/* Severity Filter Chips */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {(['all', 'bleed', 'clot', 'clean'] as const).map((sev) => {
                const active = severityFilter === sev;
                const label = {all: 'All', bleed: 'Critical', clot: 'Friction', clean: 'Strength'}[sev];
                const color = sev === 'all' ? '#1F2629' : SEVERITY_META[sev].color;
                return (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => onChangeSeverityFilter(sev)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 rounded-[3px] text-[11px] font-mono-tabular font-semibold border transition-colors ${
                      active
                        ? 'bg-[#DCE4E6] border-[#ABB1B0]'
                        : 'bg-[#FFFFFF] border-[#D6D8D6] opacity-70 hover:opacity-100'
                    }`}
                    style={{ color }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          </details>
          {/* Inspector Pin Cards Feed */}
          <div className="desk-inspector-list flex-1 overflow-y-auto">
            {inspectorPins.length === 0 ? (
              <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-6 text-center space-y-3">
                <p className="font-mono-tabular text-xs font-bold uppercase text-[#1F2629]">
                  No matching findings
                </p>
                <p className="text-xs text-[#465155]">
                  {severityFilter === 'clean'
                    ? 'No high-converting anchors passed threshold on this scope.'
                    : 'No findings match the active slide, persona, and severity combination.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onChangeSeverityFilter('all');
                    onChangePersonaFilter(null);
                    setInspectorScope('all');
                  }}
                  className="px-3 py-1.5 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] hover:bg-[#DCE4E6]"
                >
                  Reset Filters (Show All)
                </button>
              </div>
            ) : (
              inspectorPins.map((pin) => {
                const isSel = selectedPinId === pin.id;
                const sevMeta = SEVERITY_META[pin.severity];
                const perMeta = PERSONA_META[pin.persona];
                const linkedRewrite = findLinkedRewrite(pin);

                return (
                  <div
                    key={pin.id}
                    ref={(el) => {
                      cardRefs.current[pin.id] = el;
                    }}
                    className={`desk-pin-row rounded-[4px] border transition-colors ${
                      isSel
                        ? 'bg-[#EBEDEB] border-[#1F2629]/60'
                        : 'bg-[#F7F7F4] border-[#D6D8D6] hover:border-[#ABB1B0]'
                    }`}
                  >
                    {/* Card Selectable Header */}
                    <button
                      type="button"
                      data-sound="select" onClick={() => handleSelectPinFromInspector(pin)}
                      aria-expanded={isSel}
                      className="w-full p-3 text-left space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono-tabular text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[#1F2629]">{pin.id}</span>
                          <span className="text-[#576266]">
                            Slide {pin.slideIndex + 1}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className="font-bold"
                            style={{ color: sevMeta.color }}
                          >
                            {{bleed:'Critical',clot:'Friction',clean:'Strength'}[pin.severity]}
                          </span>
                          <span className="text-[#ABB1B0]" aria-hidden="true">
                            ·
                          </span>
                          <span style={{ color: perMeta.color }}>
                            {perMeta.shortLabel}
                          </span>

                        </div>
                      </div>

                      <h3 className="text-sm font-semibold text-[#1F2629] leading-snug">
                        {pin.title}
                      </h3>
                      <p className="text-[11px] text-[#576266]">{pin.category}</p>
                    </button>

                    {/* Expanded Diagnosis & Suggested fix */}
                    {isSel && (
                      <div className="desk-pin-body">
                        {/* Safe Plain-Text Quoted Bleed */}
                        <div className="bg-[#F4F4F1] border border-[#A93124]/35 rounded-[4px] p-2.5 space-y-1">
                          <p className="font-mono-tabular text-[10px] font-semibold uppercase text-[#A93124]">
                            Original wording
                          </p>
                          <p className="text-xs text-[#1F2629] break-words">
                            {pin.quotedWeakText}
                          </p>
                        </div>

                        {/* Why it matters */}
                        <div className="space-y-1">
                          <p className="font-mono-tabular text-[10px] font-semibold uppercase text-[#465155]">
                            Why it matters
                          </p>
                          <p className="text-xs text-[#424E53] leading-relaxed">
                            {pin.diagnosis}
                          </p>
                        </div>

                        {/* Emerald Suggested fix Panel */}
                        <div className="bg-[#276748]/10 border border-[#276748]/35 rounded-[4px] p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-mono-tabular text-[10px] font-semibold uppercase text-[#276748]">
                              Suggested fix
                            </p>
                            <button
                              type="button"
                              onClick={() => handleCopyFix(pin)}
                              className="px-2 py-1 rounded-[3px] bg-[#F4F4F1]/70 border border-[#276748]/40 text-[11px] font-mono-tabular text-[#276748] hover:bg-[#276748]/20 inline-flex items-center gap-1 transition-colors"
                            >
                              {copiedPinId === pin.id ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy edit
                                </>
                              )}
                            </button>
                          </div>
                          <p className="text-xs text-[#1F2629] leading-relaxed break-words">
                            {pin.surgicalFix}
                          </p>
                        </div>

                        {pin.estimatedLiftPct > 0 && <p className="desk-lift">Estimated lift · {pin.estimatedLiftPct}%</p>}
                        {linkedRewrite && (
                          <button
                            type="button"
                            onClick={() => onJumpToRewrite(linkedRewrite.id)}
                            className="w-full py-2 px-3 rounded-[4px] bg-[#FFFFFF] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            View rewrite
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </main>
  );
};

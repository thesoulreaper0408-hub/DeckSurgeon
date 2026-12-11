import React, { useEffect } from 'react';
import { ArrowLeft, CheckCircle2, Circle, Printer } from 'lucide-react';
import type { AuditReport } from '../types/audit';
import {
  PERSONA_META,
  PRIMARY_GOALS,
  SEVERITY_META,
} from '../config/appConfig';
import {
  getActiveRewriteCopy,
  resolveDisplayPinPositions,
} from '../utils/forensicLogic';

interface PrintExecutiveReportProps {
  report: AuditReport | null;
  mode: 'preview' | 'print-only';
  onClose?: () => void;
  onPrint?: () => void;
}

function getPrintScoreColor(score: number): string {
  if (score < 40) return '#DC2626';
  if (score < 60) return '#B45309';
  if (score < 75) return '#0369A1';
  return '#047857';
}

/**
 * Dedicated Ink-Friendly White-Paper Executive PDF Report.
 * - In `mode="preview"`: renders a crisp white-paper interactive document view
 *   with a floating top bar ("Print / Save as PDF" + "Return to App") that
 *   automatically hides itself during `@media print`.
 * - In `mode="print-only"`: remains hidden on screen and renders cleanly if the
 *   user presses Ctrl/Cmd+P directly inside Surgical Theatre.
 */
export const PrintExecutiveReport: React.FC<PrintExecutiveReportProps> = ({
  report,
  mode,
  onClose,
  onPrint,
}) => {
  useEffect(() => {
    if (mode !== 'preview' || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, onClose]);

  if (!report) return null;

  const bleeds = report.pins.filter((p) => p.severity === 'bleed').length;
  const clots = report.pins.filter((p) => p.severity === 'clot').length;
  const cleans = report.pins.filter((p) => p.severity === 'clean').length;
  const completedObjections = report.objections.filter(
    (o) => o.proofAssetCompleted
  ).length;
  const goalMeta = PRIMARY_GOALS.find((g) => g.id === report.primaryGoal);
  const goalLabel = goalMeta
    ? goalMeta.label
    : report.primaryGoal.replace(/_/g, ' ');
  const formattedDate = new Date(report.createdAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const handlePrint = () => {
    if (onPrint) {
      onPrint();
    } else {
      window.print();
    }
  };

  return (
    <div
      data-testid={
        mode === 'preview'
          ? 'white-paper-report-preview'
          : 'white-paper-report-hidden'
      }
      className={
        mode === 'preview'
          ? 'print-executive-report-preview font-sans'
          : 'print-executive-report-hidden bg-white text-[#0F172A] font-sans'
      }
    >
      {/* Floating Action Bar (automatically hidden via .print-hide-bar during print) */}
      {mode === 'preview' && (
        <div
          role="region"
          aria-label="Executive PDF Report Controls"
          className="print-hide-bar sticky top-0 z-50 bg-[#090B0E] border-b border-[#1E2530] text-[#F1F5F9] px-3 sm:px-6 py-2.5 shadow-md"
        >
          <div className="max-w-[920px] mx-auto flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="font-mono-tabular text-[11px] font-bold tracking-[0.14em] uppercase text-[#38BDF8] shrink-0">
                WHITE-PAPER PDF
              </span>
              <span className="text-[#2E3847] hidden sm:inline" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-[#94A3B8] truncate hidden sm:inline">
                {report.assetTitle}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handlePrint}
                className="px-3.5 py-2 rounded-[4px] bg-[#F1F5F9] hover:bg-white text-[#090B0E] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                Print / Save as PDF
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-[4px] bg-[#171D26] hover:bg-[#1D2532] border border-[#2E3847] text-[#F1F5F9] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Return to App
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* White-Paper Sheet Container */}
      <div className={mode === 'preview' ? 'py-6 px-3 sm:px-6 print:p-0' : ''}>
        <article className="print-paper-sheet max-w-[920px] mx-auto bg-white text-[#0F172A] border border-[#CBD5E1] rounded-[6px] shadow-[0_12px_36px_rgba(15,23,42,0.12)] p-5 sm:p-8 space-y-6">
          {/* SECTION 1: EXECUTIVE COVER STRIP & 3 PERSONA SCORECARDS */}
          <section className="space-y-4 pb-6 border-b border-[#CBD5E1]">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-[#0F172A] pb-4">
              <div className="space-y-1.5 min-w-0">
                <p className="font-mono-tabular text-[10px] font-bold tracking-[0.16em] uppercase text-[#475569]">
                  DECKSURGEON // EXECUTIVE CONVERSION FORENSIC REPORT
                </p>
                <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-[-0.02em] break-words">
                  {report.assetTitle}
                </h1>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                  <span>
                    <strong className="text-[#0F172A]">Target ICP:</strong>{' '}
                    {report.targetIcp}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    <strong className="text-[#0F172A]">Conversion Goal:</strong>{' '}
                    {goalLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    <strong className="text-[#0F172A]">Date:</strong>{' '}
                    {formattedDate}
                  </span>
                </div>
              </div>

              <div className="sm:text-right shrink-0 bg-[#F8FAFC] border border-[#CBD5E1] rounded-[4px] px-4 py-2.5 print-exact">
                <p
                  className="font-mono-tabular text-3xl leading-none font-bold"
                  style={{ color: getPrintScoreColor(report.compositeScore) }}
                >
                  {report.compositeScore}
                  <span className="text-sm text-[#64748B] font-normal">/100</span>
                </p>
                <p
                  className="font-mono-tabular text-[10px] font-bold uppercase tracking-wider mt-1"
                  style={{ color: getPrintScoreColor(report.compositeScore) }}
                >
                  {report.verdictBand}
                </p>
                <p className="font-mono-tabular text-[10px] text-[#475569] mt-1">
                  <span className="text-[#DC2626] font-semibold">
                    {bleeds} BLEED
                  </span>{' '}
                  ·{' '}
                  <span className="text-[#B45309] font-semibold">
                    {clots} CLOT
                  </span>{' '}
                  ·{' '}
                  <span className="text-[#047857] font-semibold">
                    {cleans} CLEAN
                  </span>
                </p>
              </div>
            </div>

            {/* Executive Diagnosis Box */}
            <div className="bg-[#F8FAFC] border border-[#CBD5E1] rounded-[4px] p-3.5 print-exact print-avoid-break">
              <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-[#475569] mb-1">
                Executive Forensic Diagnosis
              </p>
              <p className="text-xs sm:text-[13px] text-[#0F172A] leading-relaxed">
                {report.executiveSummary}
              </p>
            </div>

            {/* 3 Persona Scorecards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(['cfo', 'visitor', 'copywriter'] as const).map((pid) => {
                const p = report.personas[pid];
                const meta = PERSONA_META[pid];
                return (
                  <div
                    key={pid}
                    className="border border-[#CBD5E1] rounded-[4px] p-3 bg-white space-y-2 print-avoid-break"
                    style={{
                      borderTopWidth: '3px',
                      borderTopColor: meta.printColor,
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className="text-xs font-bold leading-snug"
                        style={{ color: meta.printColor }}
                      >
                        {meta.name}
                      </p>
                      <span
                        className="font-mono-tabular text-lg leading-none font-bold shrink-0"
                        style={{ color: meta.printColor }}
                      >
                        {p.score}
                        <span className="text-[10px] text-[#64748B] font-normal">
                          /100
                        </span>
                      </span>
                    </div>
                    <p className="text-[11px] text-[#0F172A] leading-snug font-medium">
                      {p.headlineVerdict}
                    </p>
                    <div className="pt-1.5 border-t border-[#E2E8F0] space-y-1 text-[11px]">
                      <p className="text-[#0F172A]">
                        <span className="font-mono-tabular text-[10px] font-bold uppercase text-[#DC2626] mr-1">
                          Dealbreaker:
                        </span>
                        {p.biggestDealbreaker}
                      </p>
                      <p className="text-[#475569]">
                        <span className="font-mono-tabular text-[10px] font-bold uppercase text-[#047857] mr-1">
                          Top Win:
                        </span>
                        {p.topWin}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 5-Second Blink Test Summary */}
            <div className="bg-[#F8FAFC] border border-[#CBD5E1] rounded-[4px] p-3 print-exact print-avoid-break">
              <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-[#BE123C]">
                5-Second Blink Test Verdict —{' '}
                {report.blinkTestVerdict.passed ? 'PASSED' : 'FAILED'}
              </p>
              <p className="text-xs text-[#0F172A] mt-1 leading-relaxed">
                “{report.blinkTestVerdict.coldVisitorVerdict}”
              </p>
            </div>
          </section>

          {/* SECTION 2: SLIDE-BY-SLIDE VISUAL TEARDOWN */}
          <section className="space-y-6">
            <div className="flex items-baseline justify-between border-b border-[#CBD5E1] pb-1.5">
              <h2 className="text-base font-bold text-[#0F172A]">
                Slide-by-Slide Visual Teardown
              </h2>
              <span className="font-mono-tabular text-[11px] text-[#475569]">
                {report.slides.length} SLIDES · {report.pins.length} PINNED FINDINGS
              </span>
            </div>

            {report.slides.map((slide) => {
              const slidePins = report.pins.filter(
                (p) => p.slideIndex === slide.index
              );
              const positionedPins = resolveDisplayPinPositions(slidePins);

              return (
                <div
                  key={slide.index}
                  className="space-y-3 pb-5 border-b border-[#E2E8F0] last:border-b-0"
                >
                  {/* Keep slide heading + visual figure together cleanly */}
                  <div className="space-y-2.5 print-avoid-break">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-mono-tabular text-xs font-bold uppercase text-[#0F172A]">
                        Slide {String(slide.index + 1).padStart(2, '0')} —{' '}
                        {slide.label}
                      </p>
                      <span className="font-mono-tabular text-[11px] text-[#475569]">
                        {slidePins.length} pin{slidePins.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    {slide.imageDataUrl ? (
                      <div className="bg-[#F8FAFC] border border-[#CBD5E1] rounded-[4px] p-3 text-center print-exact">
                        <div className="relative inline-block leading-none border border-[#94A3B8]/50 bg-white">
                          <img
                            src={slide.imageDataUrl}
                            alt={`Slide ${slide.index + 1}: ${slide.label}`}
                            referrerPolicy="no-referrer"
                            className="block max-w-full max-h-[380px] w-auto h-auto"
                          />
                          <svg
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 w-full h-full"
                          >
                            {positionedPins
                              .filter((item) => item.wasNudged)
                              .map(({ pin, displayX, displayY }) => (
                                <g key={`print-leader-${pin.id}`}>
                                  <line
                                    x1={pin.x}
                                    y1={pin.y}
                                    x2={displayX}
                                    y2={displayY}
                                    stroke={SEVERITY_META[pin.severity].printColor}
                                    strokeWidth="0.4"
                                    strokeDasharray="1 0.8"
                                  />
                                  <circle
                                    cx={pin.x}
                                    cy={pin.y}
                                    r="0.7"
                                    fill={SEVERITY_META[pin.severity].printColor}
                                  />
                                </g>
                              ))}
                          </svg>
                          {positionedPins.map(({ pin, displayX, displayY }) => (
                            <span
                              key={pin.id}
                              data-testid={`print-pin-${pin.id}`}
                              className="print-exact absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full font-mono-tabular text-[9px] font-bold text-white inline-flex items-center justify-center border-[1.5px] border-white shadow-sm"
                              style={{
                                left: `${displayX}%`,
                                top: `${displayY}%`,
                                backgroundColor:
                                  SEVERITY_META[pin.severity].printColor,
                              }}
                            >
                              {pin.id.replace(/^PIN-0?/i, '')}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="bg-[#F8FAFC] border border-[#CBD5E1] rounded-[4px] p-3.5 text-xs text-[#0F172A] whitespace-pre-wrap leading-relaxed print-exact">
                        <p className="font-mono-tabular text-[10px] font-bold uppercase text-[#475569] mb-1.5">
                          Raw Copy Excerpt
                        </p>
                        {slide.extractedText}
                      </div>
                    )}
                  </div>

                  {slidePins.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-[11px]">
                        <thead>
                          <tr className="bg-[#F8FAFC] border-y border-[#CBD5E1] text-left print-exact">
                            <th className="py-1.5 px-2 font-mono-tabular w-24">
                              Pin
                            </th>
                            <th className="py-1.5 px-2">Diagnosis</th>
                            <th className="py-1.5 px-2 w-[38%]">
                              Surgical Fix
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {slidePins.map((pin) => (
                            <tr key={pin.id} className="print-avoid-break">
                              <td className="py-2 px-2 align-top whitespace-nowrap font-mono-tabular">
                                <span className="font-bold text-[#0F172A] block">
                                  {pin.id}
                                </span>
                                <span
                                  className="text-[10px] font-bold"
                                  style={{
                                    color:
                                      SEVERITY_META[pin.severity].printColor,
                                  }}
                                >
                                  {pin.severity.toUpperCase()}
                                </span>
                                <span className="block text-[10px] text-[#475569]">
                                  {PERSONA_META[pin.persona].code} · +
                                  {pin.estimatedLiftPct}%
                                </span>
                              </td>
                              <td className="py-2 px-2 align-top">
                                <p className="font-semibold text-[#0F172A]">
                                  {pin.title}
                                </p>
                                <p className="text-[#475569] mt-0.5 leading-snug">
                                  {pin.diagnosis}
                                </p>
                              </td>
                              <td className="py-2 px-2 align-top text-[#047857] font-medium leading-snug">
                                {pin.surgicalFix}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* SECTION 3: WINNING BEFORE / AFTER REWRITES */}
          <section className="space-y-3 pt-2 print-page-break">
            <div className="flex items-baseline justify-between border-b border-[#CBD5E1] pb-1.5">
              <h2 className="text-base font-bold text-[#0F172A]">
                Winning Before / After Rewrite Surgery
              </h2>
              <span className="font-mono-tabular text-[11px] text-[#475569]">
                {report.rewrites.length} SELECTED WINNERS
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#F8FAFC] border-y border-[#CBD5E1] text-left print-exact">
                    <th className="py-1.5 px-2 w-36">Block &amp; Angle</th>
                    <th className="py-1.5 px-2 w-[32%]">Before (Bleeding)</th>
                    <th className="py-1.5 px-2">After (Selected Winner)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {report.rewrites.map((block) => {
                    const selected =
                      block.angles.find(
                        (a) => a.rank === block.selectedAngleRank
                      ) ?? block.angles[0];
                    const isCustomEdited = Boolean(
                      block.customEditedCopy?.[block.selectedAngleRank]?.trim()
                    );
                    return (
                      <tr key={block.id} className="print-avoid-break">
                        <td className="py-2.5 px-2 align-top font-semibold text-[#0F172A]">
                          <span className="block">{block.blockLabel}</span>
                          <span className="block text-[10px] text-[#475569] font-normal mt-0.5">
                            #{selected.rank} {selected.angleLabel}
                          </span>
                          {isCustomEdited && (
                            <span className="inline-block mt-1 font-mono-tabular text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-[2px] bg-[#FEF3C7] text-[#B45309] border border-[#F59E0B]/40 print-exact">
                              CUSTOM EDITED
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 align-top text-[#64748B] line-through decoration-[#DC2626]/40 leading-snug">
                          {block.originalCopy}
                        </td>
                        <td className="py-2.5 px-2 align-top text-[#0F172A] font-medium whitespace-pre-wrap leading-snug">
                          {getActiveRewriteCopy(block)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* SECTION 4: COMPLETE 7-OBJECTION KILLER MATRIX */}
          <section className="space-y-3 pt-4 print-page-break">
            <div className="flex items-baseline justify-between border-b border-[#CBD5E1] pb-1.5">
              <h2 className="text-base font-bold text-[#0F172A]">
                7-Objection Killer Matrix
              </h2>
              <span className="font-mono-tabular text-[11px] font-semibold text-[#047857]">
                {completedObjections} / {report.objections.length} PROOF ASSETS READY
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#F8FAFC] border-y border-[#CBD5E1] text-left print-exact">
                    <th className="py-1.5 px-2 font-mono-tabular w-24">
                      Rank &amp; Status
                    </th>
                    <th className="py-1.5 px-2">
                      Objection &amp; Drop-In FAQ Answer
                    </th>
                    <th className="py-1.5 px-2 w-[38%]">
                      Missing Proof Asset &amp; Guarantee
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {report.objections.map((obj) => (
                    <tr key={obj.id} className="print-avoid-break">
                      <td className="py-2.5 px-2 align-top whitespace-nowrap font-mono-tabular">
                        <span className="font-bold text-[#0F172A] block">
                          #{obj.rank}
                        </span>
                        <span className="text-[#DC2626] font-bold block">
                          {obj.killProbabilityPct}% KILL
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold mt-1 ${
                            obj.proofAssetCompleted
                              ? 'text-[#047857]'
                              : 'text-[#64748B]'
                          }`}
                        >
                          {obj.proofAssetCompleted ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          ) : (
                            <Circle className="w-3 h-3 shrink-0" />
                          )}
                          {obj.proofAssetCompleted ? 'READY' : 'OPEN'}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 align-top">
                        <p className="font-semibold text-[#0F172A]">
                          {obj.objectionTitle}
                        </p>
                        <p className="text-[#475569] mt-1 leading-snug">
                          {obj.faqAnswerBlock}
                        </p>
                      </td>
                      <td className="py-2.5 px-2 align-top space-y-1.5 leading-snug">
                        <p className="text-[#0F172A]">
                          <strong className="font-mono-tabular text-[10px] uppercase text-[#475569] mr-1">
                            Proof:
                          </strong>
                          {obj.missingProofAsset}
                        </p>
                        <p className="text-[#047857]">
                          <strong className="font-mono-tabular text-[10px] uppercase mr-1">
                            Guarantee:
                          </strong>
                          {obj.riskReversalGuarantee}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <footer className="pt-3 border-t border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-tabular text-[#64748B]">
            <span>DECKSURGEON · MULTI-PERSONA CONVERSION TEARDOWN LAB</span>
            <span>REPORT ID: {report.id}</span>
          </footer>
        </article>
      </div>
    </div>
  );
};

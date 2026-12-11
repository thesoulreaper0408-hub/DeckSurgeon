import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, GitCompare, X } from 'lucide-react';
import type { AuditReport, PersonaId } from '../types/audit';
import { PERSONA_META, SEVERITY_META, getScoreColor } from '../config/appConfig';
import { computeAuditDelta } from '../utils/forensicLogic';

interface DeltaCompareModalProps {
  v1: AuditReport;
  v2: AuditReport;
  onClose: () => void;
}

export const DeltaCompareModal: React.FC<DeltaCompareModalProps> = ({
  v1,
  v2,
  onClose,
}) => {
  const [showPins, setShowPins] = useState(true);
  const delta = computeAuditDelta(v1, v2);

  const formatSigned = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const deltaColor = (n: number, invert = false) => {
    if (n === 0) return '#465155';
    const good = invert ? n < 0 : n > 0;
    return good ? '#276748' : '#A93124';
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="v1 vs v2 Score Delta Comparison"
      className="fixed inset-0 z-50 bg-[#F4F4F1]/92 flex flex-col overflow-hidden"
    >
      <header className="h-[52px] px-4 sm:px-6 bg-[#FFFFFF] border-b border-[#D6D8D6] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <GitCompare className="w-4 h-4 text-[#276748] shrink-0" />
          <h2 className="text-sm font-semibold text-[#1F2629] truncate">
            v1 vs v2 Score Delta Comparison
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close delta comparison"
          className="w-8 h-8 rounded-[4px] border border-[#D6D8D6] hover:border-[#ABB1B0] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629]"
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-6xl mx-auto space-y-5">
          {/* Hero Composite Delta Panel */}
          <section className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="font-mono-tabular text-[11px] uppercase text-[#465155]">
                Composite Forensic Score Delta
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className="font-mono-tabular text-3xl font-bold"
                  style={{ color: getScoreColor(v1.compositeScore) }}
                >
                  {v1.compositeScore}/100
                </span>
                <ArrowRight className="w-5 h-5 text-[#576266]" />
                <span
                  className="font-mono-tabular text-3xl font-bold"
                  style={{ color: getScoreColor(v2.compositeScore) }}
                >
                  {v2.compositeScore}/100
                </span>
                <span
                  data-testid="composite-delta-badge"
                  className="font-mono-tabular text-sm font-bold px-2.5 py-1 rounded-[4px] border"
                  style={{
                    color: deltaColor(delta.compositeDelta),
                    backgroundColor: `${deltaColor(delta.compositeDelta)}1A`,
                    borderColor: `${deltaColor(delta.compositeDelta)}55`,
                  }}
                >
                  {formatSigned(delta.compositeDelta)} PTS
                  {delta.compositePctChange !== null
                    ? ` (${delta.compositePctChange > 0 ? '+' : ''}${delta.compositePctChange}%)`
                    : ' (N/A from 0 baseline)'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 font-mono-tabular text-xs">
              <div>
                <span className="text-[#576266] block text-[10px]">CRITICAL BLEEDS</span>
                <span className="text-[#1F2629] font-bold">
                  {delta.v1Bleeds} Bleeds → {delta.v2Bleeds} Bleeds{' '}
                  <span style={{ color: deltaColor(delta.bleedDelta, true) }}>
                    ({formatSigned(delta.bleedDelta)})
                  </span>
                </span>
              </div>
              <div>
                <span className="text-[#576266] block text-[10px]">CLOTS</span>
                <span className="text-[#1F2629] font-bold">
                  {delta.v1Clots} → {delta.v2Clots}{' '}
                  <span style={{ color: deltaColor(delta.clotDelta, true) }}>
                    ({formatSigned(delta.clotDelta)})
                  </span>
                </span>
              </div>
              <div>
                <span className="text-[#576266] block text-[10px]">CLEAN ANCHORS</span>
                <span className="text-[#1F2629] font-bold">
                  {delta.v1Cleans} → {delta.v2Cleans}{' '}
                  <span style={{ color: deltaColor(delta.cleanDelta) }}>
                    ({formatSigned(delta.cleanDelta)})
                  </span>
                </span>
              </div>
            </div>
          </section>

          {/* 3-Persona Delta Grid */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(['cfo', 'visitor', 'copywriter'] as PersonaId[]).map((pid) => {
              const meta = PERSONA_META[pid];
              const s1 = v1.personas[pid].score;
              const s2 = v2.personas[pid].score;
              const diff = s2 - s1;

              return (
                <div
                  key={pid}
                  className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1F2629]">
                      {meta.name}
                    </span>
                    <span
                      className="font-mono-tabular text-xs font-bold"
                      style={{ color: deltaColor(diff) }}
                    >
                      {formatSigned(diff)} PTS
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 font-mono-tabular">
                    <span className="text-lg text-[#465155]">{s1}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#576266]" />
                    <span
                      className="text-2xl font-bold"
                      style={{ color: meta.color }}
                    >
                      {s2}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 bg-[#F7F7F4] rounded-[2px] overflow-hidden">
                      <div
                        className="h-full bg-[#576266]"
                        style={{ width: `${s1}%` }}
                      />
                    </div>
                    <div className="h-1.5 bg-[#F7F7F4] rounded-[2px] overflow-hidden">
                      <div
                        className="h-full"
                        style={{ width: `${s2}%`, backgroundColor: meta.color }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </section>

          {/* Slide 1 Side-by-Side Visual / Copy Compare */}
          <section className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] overflow-hidden">
            <div className="px-4 py-2.5 bg-[#F7F7F4] border-b border-[#D6D8D6] flex items-center justify-between">
              <span className="font-mono-tabular text-xs font-semibold uppercase text-[#465155]">
                Slide 01 Side-by-Side Comparison
              </span>
              <button
                type="button"
                onClick={() => setShowPins((p) => !p)}
                className="px-2.5 py-1 rounded-[4px] border border-[#D6D8D6] bg-[#FFFFFF] text-[11px] text-[#465155] hover:text-[#1F2629] inline-flex items-center gap-1.5"
              >
                {showPins ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {showPins ? 'Hide Pin Dots' : 'Show Pin Dots'}
              </button>
            </div>

            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                { label: 'BASELINE (v1)', audit: v1 },
                { label: 'REVISION (v2)', audit: v2 },
              ].map(({ label, audit }) => {
                const s0 = audit.slides[0];
                const s0Pins = audit.pins.filter((p) => p.slideIndex === 0);
                return (
                  <div key={audit.id} className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono-tabular">
                      <span className="text-[#465155]">
                        {label} · {audit.assetTitle}
                      </span>
                      <span
                        className="font-bold"
                        style={{ color: getScoreColor(audit.compositeScore) }}
                      >
                        {audit.compositeScore}/100
                      </span>
                    </div>

                    {(() => {
                      const slide0Img = s0?.imageDataUrl ?? audit.thumbnailDataUrl ?? null;
                      return slide0Img ? (
                      <div className="bg-[#F4F4F1] border border-[#D6D8D6] rounded-[4px] p-2 flex items-center justify-center">
                        <div className="relative inline-block leading-none">
                          <img
                            src={slide0Img}
                            alt={`${label} Slide 1`}
                            referrerPolicy="no-referrer"
                            className="block max-w-full max-h-[340px] w-auto h-auto rounded-[3px]"
                          />
                          {showPins &&
                            s0Pins.map((pin) => (
                              <span
                                key={pin.id}
                                className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full font-mono-tabular text-[9px] font-bold text-[#F4F4F1] inline-flex items-center justify-center border border-[#F4F4F1]"
                                style={{
                                  left: `${pin.x}%`,
                                  top: `${pin.y}%`,
                                  backgroundColor: SEVERITY_META[pin.severity].color,
                                }}
                              >
                                {pin.id.replace(/^PIN-0?/i, '')}
                              </span>
                            ))}
                        </div>
                      </div>
                    ) : (
                      <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] overflow-hidden min-h-[220px] flex flex-col">
                        <div className="px-3 py-1.5 bg-[#F4F4F1] border-b border-[#D6D8D6] flex items-center justify-between text-[10px] font-mono-tabular text-[#324E5B]">
                          <span>RAW COPY · {s0?.label || 'SECTION 01'}</span>
                          <span className="text-[#576266]">TEXT-ONLY ASSET</span>
                        </div>
                        <div className="p-4 text-xs text-[#424E53] whitespace-pre-wrap leading-relaxed max-h-[300px] overflow-y-auto">
                          {s0?.extractedText || 'No Slide 1 copy text available.'}
                        </div>
                      </div>
                    );
                    })()}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

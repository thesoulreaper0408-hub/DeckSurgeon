import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import type { AuditReport, RewriteAngle, RewriteBlock } from '../types/audit';
import {
  countWords,
  generateWinnersMarkdown,
  getActiveRewriteCopy,
  validateRewriteAngles,
} from '../utils/forensicLogic';
import { copyTextToClipboard } from '../utils/exportHelpers';

interface RerollUndoSnapshot {
  angles: [RewriteAngle, RewriteAngle, RewriteAngle];
  customEditedCopy: Record<1 | 2 | 3, string | null>;
  selectedAngleRank: 1 | 2 | 3;
}

interface SurgeryRoomViewProps {
  paidToken: string | null;
  report: AuditReport;
  focusedBlockId: string | null;
  onUpdateRewriteBlock: (blockId: string, updater: (block: RewriteBlock) => RewriteBlock) => void;
  onJumpToPin: (pinId: string) => void;
  onShowToast: (type: 'success' | 'warning' | 'error' | 'info', message: string) => void;
}

const QUICK_DIRECTIONS = [
  'Shorter & Punchier (under 12 words)',
  'Harder Financial Proof & CFO Payback',
  'More Aggressive Status-Quo Pain',
];

export const SurgeryRoomView: React.FC<SurgeryRoomViewProps> = ({
  report,
  paidToken,
  focusedBlockId,
  onUpdateRewriteBlock,
  onJumpToPin,
  onShowToast,
}) => {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [passageId, setPassageId] = useState(focusedBlockId ?? report.rewrites[0]?.id);
  const activePassage = report.rewrites.find(block => block.id === passageId) ?? report.rewrites[0];
  const [previewMode, setPreviewMode] = useState<'before' | 'after'>('after');

  // Inline editing state per block
  const [editDrafts, setEditDrafts] = useState<Record<string, string>>({});
  const draftKey = (block: RewriteBlock) => {
    const angle = block.angles.find(candidate => candidate.rank === block.selectedAngleRank);
    return JSON.stringify([report.id, block.id, block.selectedAngleRank, angle?.rewrittenCopy]);
  };
  const closeDraft = (block: RewriteBlock) => {
    setEditDrafts(current => {
      const next = { ...current };
      delete next[draftKey(block)];
      return next;
    });
  };

  // Regenerate drawer state
  const [rerollOpenId, setRerollOpenId] = useState<string | null>(null);
  const [rerollDirections, setRerollDirections] = useState<Record<string, string>>({});
  const [rerollingIds, setRerollingIds] = useState<Set<string>>(new Set());
  const [rerollErrors, setRerollErrors] = useState<Record<string, string | null>>({});
  const [undoSnapshots, setUndoSnapshots] = useState<
    Record<string, RerollUndoSnapshot>
  >({});

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const rerollControllersRef = useRef<Record<string, AbortController>>({});
  const rerollRunIdsRef = useRef<Record<string, number>>({});
  const reportRef = useRef<AuditReport>(report);
  reportRef.current = report;

  useEffect(() => {
    const controllers = rerollControllersRef.current;
    return () => {
      Object.values(controllers).forEach((c) => c.abort());
    };
  }, []);

  useEffect(() => {
    if (!focusedBlockId) return;
    setPassageId(focusedBlockId);
  }, [focusedBlockId]);

  // Map live preview slots
  const previewSlots = useMemo(() => {
    const findSlot = (slot: RewriteBlock['slotType'], fallbackIdx: number) =>
      report.rewrites.find((b) => b.slotType === slot) ?? report.rewrites[fallbackIdx];

    const hBlock = findSlot('headline', 0);
    const sBlock = findSlot('subheadline', 1);
    const bBlock = findSlot('value_bullets', 2);
    const cBlock = findSlot('cta', 3);

    const pick = (block?: RewriteBlock) => {
      if (!block) return '';
      return previewMode === 'before'
        ? block.originalCopy
        : getActiveRewriteCopy(block);
    };

    const bulletsRaw = pick(bBlock);
    const bullets = bulletsRaw
      .split(/\n|·/)
      .map((l) => l.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 3);

    return {
      headline: pick(hBlock),
      subheadline: pick(sBlock),
      bullets,
      cta: pick(cBlock),
    };
  }, [report.rewrites, previewMode]);

  const handleCopyAllWinners = async () => {
    const md = generateWinnersMarkdown(report);
    const ok = await copyTextToClipboard(md);
    if (ok) {
      onShowToast('success', 'Copied all selected winning rewrites as Markdown.');
    } else {
      onShowToast('error', 'Failed to copy to clipboard.');
    }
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

  const handleCopyBlock = async (block: RewriteBlock) => {
    const text = getActiveRewriteCopy(block);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      setCopiedId(block.id);
      onShowToast('success', `Copied ${block.blockLabel}.`);
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedId((c) => (c === block.id ? null : c));
      }, 1800);
    }
  };

  const handleStartEdit = (block: RewriteBlock) => {
    setEditDrafts(current => ({ ...current, [draftKey(block)]: getActiveRewriteCopy(block) }));
  };

  const handleSaveEdit = (block: RewriteBlock) => {
    const trimmed = (editDrafts[draftKey(block)] ?? '').trim();
    onUpdateRewriteBlock(block.id, (prev) => ({
      ...prev,
      customEditedCopy: {
        ...prev.customEditedCopy,
        [block.selectedAngleRank]: trimmed || null,
      },
    }));
    closeDraft(block);
    onShowToast('success', 'Updated the selected rewrite.');
  };

  const handleResetEdit = (block: RewriteBlock) => {
    onUpdateRewriteBlock(block.id, (prev) => ({
      ...prev,
      customEditedCopy: {
        ...prev.customEditedCopy,
        [prev.selectedAngleRank]: null,
      },
    }));
    closeDraft(block);
    onShowToast('info', 'Restored original AI angle copy.');
  };

  const handleCancelReroll = (blockId: string) => {
    // Advance run token so any late promise settlement from the aborted run is ignored
    rerollRunIdsRef.current[blockId] = (rerollRunIdsRef.current[blockId] ?? 0) + 1;
    const controller = rerollControllersRef.current[blockId];
    if (controller) {
      controller.abort();
      delete rerollControllersRef.current[blockId];
    }
    setRerollingIds((prev) => {
      const next = new Set(prev);
      next.delete(blockId);
      return next;
    });
    setRerollErrors((prev) => ({ ...prev, [blockId]: null }));
    onShowToast('info', 'Regenerate cancelled. Existing angles preserved.');
  };

  const handleReroll = async (block: RewriteBlock) => {
    const direction = (rerollDirections[block.id] ?? '').trim();
    if (!direction) {
      setRerollErrors((prev) => ({
        ...prev,
        [block.id]: 'Enter a custom direction or click a quick chip first.',
      }));
      return;
    }
    if (rerollingIds.has(block.id) || rerollControllersRef.current[block.id]) return;

    const runId = (rerollRunIdsRef.current[block.id] ?? 0) + 1;
    rerollRunIdsRef.current[block.id] = runId;
    const controller = new AbortController();
    rerollControllersRef.current[block.id] = controller;

    setRerollErrors((prev) => ({ ...prev, [block.id]: null }));
    setRerollingIds((prev) => new Set(prev).add(block.id));

    try {
      const resp = await fetch('/api/reroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(paidToken ? { Authorization: 'Bearer ' + paidToken } : {}) },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          assetTitle: report.assetTitle,
          targetIcp: report.targetIcp,
          primaryGoal: report.primaryGoal,
          slotType: block.slotType,
          blockLabel: block.blockLabel,
          originalCopy: block.originalCopy,
          whyItBleeds: block.whyItBleeds,
          currentAngles: block.angles,
          customDirection: direction,
        }),
        signal: controller.signal,
      });
      const data = await resp.json().catch(() => ({}));
      if (controller.signal.aborted || rerollRunIdsRef.current[block.id] !== runId) {
        return;
      }

      if (!resp.ok) {
        throw new Error(data?.error || `Regenerate request failed (HTTP ${resp.status}).`);
      }

      const latestBlock =
        reportRef.current.rewrites.find((b) => b.id === block.id) ?? block;

      const validatedAngles = validateRewriteAngles(data?.angles, latestBlock.originalCopy, {
        previousAngles: latestBlock.angles,
      });

      if (controller.signal.aborted || rerollRunIdsRef.current[block.id] !== runId) {
        return;
      }

      // Capture Undo snapshot from the latest committed block state right before replacing
      setUndoSnapshots((prev) => ({
        ...prev,
        [block.id]: {
          angles: latestBlock.angles,
          customEditedCopy: {
            1: latestBlock.customEditedCopy?.[1] ?? null,
            2: latestBlock.customEditedCopy?.[2] ?? null,
            3: latestBlock.customEditedCopy?.[3] ?? null,
          },
          selectedAngleRank: latestBlock.selectedAngleRank,
        },
      }));
      onUpdateRewriteBlock(block.id, (prev) => ({
        ...prev,
        angles: validatedAngles,
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
      }));
      onShowToast('success', `Generated three new rewrites for ${block.blockLabel}.`);
    } catch (err) {
      if (
        controller.signal.aborted ||
        rerollRunIdsRef.current[block.id] !== runId ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Regenerate failed.';
      setRerollErrors((prev) => ({ ...prev, [block.id]: msg }));
      onShowToast('error', msg);
    } finally {
      if (rerollRunIdsRef.current[block.id] === runId) {
        if (rerollControllersRef.current[block.id] === controller) {
          delete rerollControllersRef.current[block.id];
        }
        setRerollingIds((prev) => {
          const next = new Set(prev);
          next.delete(block.id);
          return next;
        });
      }
    }
  };

  const handleUndoReroll = (blockId: string) => {
    const snap = undoSnapshots[blockId];
    if (!snap) return;
    onUpdateRewriteBlock(blockId, (prev) => ({
      ...prev,
      angles: snap.angles,
      customEditedCopy: { ...snap.customEditedCopy },
      selectedAngleRank: snap.selectedAngleRank,
    }));
    setUndoSnapshots((prev) => {
      const next = { ...prev };
      delete next[blockId];
      return next;
    });
    onShowToast('info', 'Reverted to previous angles, selection, and custom edits.');
  };

  return (
    <main className="ds-report-view max-w-[1440px] mx-auto px-3 sm:px-5 py-5 space-y-5">
      {/* Top Action Bar */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[#1F2629] tracking-[-0.02em]">
            Rewrites
          </h1>
          <p className="text-xs font-mono-tabular text-[#465155] mt-0.5">
            {report.rewrites.length} passages ·{' '}
            choose a passage to edit
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPreviewOpen((v) => !v)}
            className="px-3 py-2 rounded-[4px] bg-[#FFFFFF] hover:bg-[#EBEDEB] border border-[#D6D8D6] text-xs font-medium text-[#465155] hover:text-[#1F2629] inline-flex items-center gap-1.5"
          >
            {previewOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            {previewOpen ? 'Hide preview' : 'Show preview'}
          </button>

          <button
            type="button"
            onClick={handleCopyAllWinners}
            className="px-3.5 py-2 rounded-[4px] bg-[#1F2629] hover:bg-[#354348] text-[#F4F4F1] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy selected rewrites
          </button>
        </div>
      </section>

      {/* Collapsible Copy preview Preview Frame */}
      {previewOpen && (
        <section
          aria-label="Copy preview Preview"
          className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] overflow-hidden"
        >
          <div className="px-4 py-2.5 bg-[#F7F7F4] border-b border-[#D6D8D6] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 text-xs text-[#465155]">
              <span className="font-mono-tabular text-[11px] uppercase font-semibold text-[#1F2629]">
                Preview
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {report.assetType === 'pitch_deck'
                  ? '16:9 Keynote Slide Preview'
                  : 'Browser Hero Preview'}
              </span>
            </div>

            {/* Tactile BEFORE vs AFTER Flip Switch */}
            <div
              role="group"
              aria-label="Preview state toggle"
              className="inline-flex items-center p-0.5 bg-[#F4F4F1] border border-[#ABB1B0] rounded-[4px]"
            >
              <button
                type="button"
                data-sound="select" onClick={() => setPreviewMode('before')}
                aria-pressed={previewMode === 'before'}
                className={`px-3 py-1.5 rounded-[3px] font-mono-tabular text-[11px] font-bold transition-colors ${
                  previewMode === 'before'
                    ? 'bg-[#A93124]/20 text-[#A93124] border border-[#A93124]/45'
                    : 'text-[#465155] hover:text-[#1F2629]'
                }`}
              >
                Original
              </button>
              <button
                type="button"
                data-sound="select" onClick={() => setPreviewMode('after')}
                aria-pressed={previewMode === 'after'}
                className={`px-3 py-1.5 rounded-[3px] font-mono-tabular text-[11px] font-bold transition-colors ${
                  previewMode === 'after'
                    ? 'bg-[#276748]/20 text-[#276748] border border-[#276748]/45'
                    : 'text-[#465155] hover:text-[#1F2629]'
                }`}
              >
                Rewrite
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-6 bg-[#F4F4F1]">
            <div
              className={`max-w-4xl mx-auto rounded-[6px] border overflow-hidden transition-colors ${
                previewMode === 'before'
                  ? 'border-[#A93124]/40 bg-[#FFFFFF]'
                  : 'border-[#276748]/45 bg-[#FFFFFF]'
              }`}
            >
              {/* Rendered Copy Surface */}
              <div className="p-6 sm:p-8 space-y-5">
                <h2 className="text-xl sm:text-2xl font-bold text-[#1F2629] leading-tight tracking-[-0.02em] text-balance">
                  {previewSlots.headline}
                </h2>
                <p className="text-sm sm:text-[15px] text-[#465155] leading-relaxed max-w-3xl">
                  {previewSlots.subheadline}
                </p>

                {previewSlots.bullets.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                    {previewSlots.bullets.map((b, idx) => (
                      <div
                        key={idx}
                        className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3 text-xs text-[#424E53] leading-relaxed"
                      >
                        <span
                          className="font-mono-tabular text-[10px] font-bold block mb-1"
                          style={{
                            color: previewMode === 'before' ? '#A93124' : '#276748',
                          }}
                        >
                          0{idx + 1}
                        </span>
                        {b}
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-[#D6D8D6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div
                    className={`px-4 py-2.5 rounded-[4px] text-xs font-bold inline-flex items-center whitespace-nowrap shrink-0 self-start sm:self-auto ${
                      previewMode === 'before'
                        ? 'bg-[#D6D8D6] text-[#465155]'
                        : 'bg-[#276748] text-[#F4F4F1]'
                    }`}
                  >
                    {(previewSlots.cta.split('|')[0]?.trim() || previewSlots.cta).replace(/\s*->\s*/g, ' → ')}
                  </div>
                  {previewSlots.cta.includes('|') && (
                    <p className="text-xs text-[#465155]">
                      {previewSlots.cta.split('|').slice(1).join('|').trim()}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Split-Panel Surgery Cards */}
      <section className="space-y-4">
        {activePassage && <label className="desk-passage">Passage
          <select value={activePassage.id} onChange={event => setPassageId(event.target.value)}>
            {report.rewrites.map(block => <option key={block.id} value={block.id}>{block.blockLabel}</option>)}
          </select></label>}
        {report.rewrites.filter(b => b.id === activePassage?.id).map((block) => {
          const activeRank = block.selectedAngleRank;
          const activeAngle =
            block.angles.find((a) => a.rank === activeRank) ?? block.angles[0];
          const activeCopy = getActiveRewriteCopy(block);
          const hasCustomEdit = Boolean(block.customEditedCopy?.[activeRank]);
          const origWords = countWords(block.originalCopy);
          const newWords = countWords(activeCopy);
          const editDraft = editDrafts[draftKey(block)];
          const isEditing = editDraft !== undefined;
          const isRerollOpen = rerollOpenId === block.id;
          const isRerolling = rerollingIds.has(block.id);
          const hasUndo = Boolean(undoSnapshots[block.id]);

          return (
            <article
              key={block.id}
              className="desk-rewrite-spread bg-[#FFFFFF] border border-[#D6D8D6] overflow-hidden grid grid-cols-1 lg:grid-cols-12"
            >
              {/* Left Panel: BLEEDING ORIGINAL */}
              <div className="lg:col-span-5 bg-[#F7F7F4] p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-[#D6D8D6] flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] font-bold uppercase tracking-wider text-[#A93124]">
                      {block.blockLabel}
                    </span>
                    {block.linkedPinId && (
                      <button
                        type="button"
                        onClick={() => onJumpToPin(block.linkedPinId!)}
                        className="font-mono-tabular text-[11px] text-[#465155] hover:text-[#1F2629] inline-flex items-center gap-1"
                      >
                        <span>{block.linkedPinId}</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  <div className="desk-original-passage">
                    <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#576266]">
                      <span>Original</span>
                      <span>{origWords} WORDS</span>
                    </div>
                    <p className="text-sm text-[#424E53] leading-relaxed whitespace-pre-wrap">
                      {block.originalCopy}
                    </p>
                  </div>
                </div>

                <div className="space-y-1">
                  <p className="font-mono-tabular text-[10px] font-semibold uppercase text-[#A93124]">
                    Why change it
                  </p>
                  <p className="text-xs text-[#465155] leading-relaxed">
                    {block.whyItBleeds}
                  </p>
                </div>
              </div>

              {/* Right Panel: Suggested rewrites (3 Selectable Angles) */}
              <div className="lg:col-span-7 p-4 sm:p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3.5">
                  {/* 3 Selectable Angle Tabs */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {block.angles.map((angle) => {
                      const selected = activeRank === angle.rank;
                      return (
                        <button
                          key={angle.rank}
                          type="button"
                          disabled={isRerolling}
                          onClick={() => {
                            if (isRerolling) return;
                            onUpdateRewriteBlock(block.id, (prev) => ({
                              ...prev,
                              selectedAngleRank: angle.rank,
                            }));
                          }}
                          aria-pressed={selected}
                          className={`px-3 py-1.5 rounded-[4px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                            selected
                              ? 'bg-[#276748]/14 border-[#276748]/50 text-[#1F2629]'
                              : 'bg-[#F7F7F4] border-[#D6D8D6] text-[#465155] hover:text-[#1F2629] hover:border-[#ABB1B0]'
                          }`}
                        >
                          <span className="font-mono-tabular text-[10px] text-[#276748] font-bold">
                            #{angle.rank}
                          </span>
                          <span>{angle.angleLabel}</span>
                          {selected && (
                            <Check className="w-3.5 h-3.5 text-[#276748]" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Active Angle Copy or Inline Editor */}
                  <div className="desk-selected-passage">
                    <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                      <span className="text-[#276748] font-semibold uppercase">
                        Selected edit {hasCustomEdit ? '· Edited' : ''}
                      </span>
                      <span className="text-[#465155]">
                        {origWords}W → {newWords}W
                      </span>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          value={editDraft}
                          onChange={e => {
                            const value = e.target.value;
                            setEditDrafts(current => ({ ...current, [draftKey(block)]: value }));
                          }}
                          rows={4}
                          aria-label={`Edit copy for ${block.blockLabel}`}
                          className="w-full bg-[#F4F4F1] border border-[#324E5B] rounded-[4px] p-2.5 text-sm text-[#1F2629]"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(block)}
                            className="px-3 py-1.5 rounded-[4px] bg-[#276748] text-[#F4F4F1] text-xs font-bold"
                          >
                            Save Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => closeDraft(block)}
                            className="px-3 py-1.5 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-xs text-[#465155]"
                          >
                            Cancel
                          </button>
                          {hasCustomEdit && (
                            <button
                              type="button"
                              onClick={() => handleResetEdit(block)}
                              className="px-3 py-1.5 rounded-[4px] text-xs text-[#81520C] hover:underline inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Reset to AI
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="text-[14.5px] font-medium text-[#1F2629] leading-relaxed whitespace-pre-wrap">
                        {activeCopy}
                      </p>
                    )}
                  </div>

                  {/* Rationale */}
                  <p className="text-xs text-[#465155]">
                    <span className="font-mono-tabular text-[10px] uppercase text-[#576266] mr-1.5">
                      Rationale:
                    </span>
                    {activeAngle.rationale}
                  </p>
                </div>

                {/* Action Row & Per-Card Re-Roll Drawer */}
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyBlock(block)}
                      className="px-3 py-1.5 rounded-[4px] bg-[#EBEDEB] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] inline-flex items-center gap-1.5"
                    >
                      {copiedId === block.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#276748]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy rewrite
                        </>
                      )}
                    </button>

                    {!isEditing && (
                      <button
                        type="button"
                        disabled={isRerolling}
                        onClick={() => handleStartEdit(block)}
                        className="px-3 py-1.5 rounded-[4px] bg-[#F7F7F4] hover:bg-[#EBEDEB] border border-[#D6D8D6] text-xs font-medium text-[#465155] hover:text-[#1F2629] inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit wording
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isRerolling}
                      onClick={() =>
                        setRerollOpenId(isRerollOpen ? null : block.id)
                      }
                      aria-expanded={isRerollOpen}
                      className="px-3 py-1.5 rounded-[4px] bg-[#665081]/12 hover:bg-[#665081]/20 border border-[#665081]/40 text-xs font-semibold text-[#665081] inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isRerolling ? 'animate-spin' : ''}`}
                      />
                      {isRerolling ? 'Generating…' : 'Generate alternatives'}
                    </button>

                    {hasUndo && (
                      <button
                        type="button"
                        disabled={isRerolling}
                        onClick={() => handleUndoReroll(block.id)}
                        className="px-2.5 py-1.5 rounded-[4px] border border-[#D6D8D6] text-xs text-[#465155] hover:text-[#1F2629] inline-flex items-center gap-1 disabled:opacity-40"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        Undo generation
                      </button>
                    )}
                  </div>

                  {isRerollOpen && (
                    <div className="bg-[#F7F7F4] border border-[#665081]/35 rounded-[4px] p-3 space-y-2.5">
                      <label
                        htmlFor={`reroll-input-${block.id}`}
                        className="block font-mono-tabular text-[10px] font-semibold uppercase text-[#665081]"
                      >
                        Rewrite instructions
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id={`reroll-input-${block.id}`}
                          type="text"
                          disabled={isRerolling}
                          value={rerollDirections[block.id] ?? ''}
                          onChange={(e) =>
                            setRerollDirections((prev) => ({
                              ...prev,
                              [block.id]: e.target.value,
                            }))
                          }
                          placeholder="e.g., Shorter under 10 words, emphasize SOC2 & 14-day payback"
                          className="flex-1 bg-[#F4F4F1] border border-[#D6D8D6] focus:border-[#665081] rounded-[4px] px-3 py-2 text-xs text-[#1F2629] disabled:opacity-55"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isRerolling}
                            onClick={() => handleReroll(block)}
                            className="px-3.5 py-2 rounded-[4px] bg-[#665081] hover:bg-[#674783] text-[#F4F4F1] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {isRerolling ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Generating...
                              </>
                            ) : (
                              'Generate 3 Fresh Angles'
                            )}
                          </button>
                          {isRerolling && (
                            <button
                              type="button"
                              onClick={() => handleCancelReroll(block.id)}
                              aria-label={`Cancel re-roll for ${block.blockLabel}`}
                              className="px-2.5 py-2 rounded-[4px] border border-[#A93124]/50 bg-[#A93124]/10 text-[#A93124] hover:bg-[#A93124]/20 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <X className="w-3.5 h-3.5" />
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_DIRECTIONS.map((dir) => (
                          <button
                            key={dir}
                            type="button"
                            disabled={isRerolling}
                            onClick={() =>
                              setRerollDirections((prev) => ({
                                ...prev,
                                [block.id]: dir,
                              }))
                            }
                            className="px-2 py-1 rounded-[3px] bg-[#FFFFFF] border border-[#D6D8D6] hover:border-[#ABB1B0] text-[11px] text-[#465155] hover:text-[#1F2629] disabled:opacity-45"
                          >
                            {dir}
                          </button>
                        ))}
                      </div>

                      {rerollErrors[block.id] && (
                        <div
                          role="alert"
                          className="bg-[#A93124]/10 border border-[#A93124]/35 rounded-[4px] px-2.5 py-2 flex items-center justify-between gap-2 text-xs text-[#A93124]"
                        >
                          <span>{rerollErrors[block.id]}</span>
                          <button
                            type="button"
                            onClick={() => handleReroll(block)}
                            className="underline font-semibold shrink-0 hover:text-[#26353A]"
                          >
                            Retry
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </section>
    </main>
  );
};

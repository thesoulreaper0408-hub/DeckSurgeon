import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  EyeOff,
  RotateCcw,
  Timer,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AuditReport,
  BlinkGutAnswer,
  BlinkTestSession,
} from '../types/audit';
import { getScoreColor } from '../config/appConfig';

interface BlinkTestModalProps {
  report: AuditReport;
  onClose: () => void;
  onSelectPin: (pinId: string) => void;
  onSaveSession: (session: BlinkTestSession) => void;
}

type BlinkStage = 'briefing' | 'exposure' | 'questions' | 'verdict';

const EXPOSURE_DURATION_MS = 5000;

const GUT_CHECK_QUESTIONS: Array<{
  key: 'sellsClear' | 'buyerObvious' | 'proofVisible';
  prompt: string;
  sublabel: string;
}> = [
  {
    key: 'sellsClear',
    prompt: 'Know what it sells?',
    sublabel: 'Could you explain the literal product category to a coworker?',
  },
  {
    key: 'buyerObvious',
    prompt: 'Target buyer obvious?',
    sublabel: 'Was the exact ICP, role, or stage crystal clear in 5 seconds?',
  },
  {
    key: 'proofVisible',
    prompt: 'Real proof visible?',
    sublabel: 'Did you spot real product UI, hard metrics, or credible traction?',
  },
];

const ANSWER_OPTIONS: Array<{
  value: BlinkGutAnswer;
  label: string;
  activeClass: string;
}> = [
  {
    value: 'yes',
    label: 'Yes',
    activeClass: 'bg-[#276748]/20 border-[#276748] text-[#276748]',
  },
  {
    value: 'no',
    label: 'No',
    activeClass: 'bg-[#A93124]/20 border-[#A93124] text-[#A93124]',
  },
  {
    value: 'unsure',
    label: 'Unsure',
    activeClass: 'bg-[#81520C]/20 border-[#81520C] text-[#81520C]',
  },
];

function formatGutLabel(val: BlinkGutAnswer | null): string {
  if (val === 'yes') return 'Yes';
  if (val === 'no') return 'No';
  if (val === 'unsure') return 'Unsure';
  return '(Skipped)';
}

function getGutColor(val: BlinkGutAnswer | null): string {
  if (val === 'yes') return '#276748';
  if (val === 'no') return '#A93124';
  if (val === 'unsure') return '#81520C';
  return '#576266';
}

export const BlinkTestModal: React.FC<BlinkTestModalProps> = ({
  report,
  onClose,
  onSelectPin,
  onSaveSession,
}) => {
  const [stage, setStage] = useState<BlinkStage>('briefing');
  const [remainingMs, setRemainingMs] = useState<number>(EXPOSURE_DURATION_MS);
  const [imageReady, setImageReady] = useState<boolean>(!report.slides[0]?.imageDataUrl);
  const [imageLoadError, setImageLoadError] = useState<boolean>(false);
  const [imageRetryKey, setImageRetryKey] = useState<number>(0);
  const [pausedHidden, setPausedHidden] = useState<boolean>(false);

  const [sellsClear, setSellsClear] = useState<BlinkGutAnswer | null>(
    report.lastBlinkTestSession?.gutChecks?.sellsClear ?? null
  );
  const [buyerObvious, setBuyerObvious] = useState<BlinkGutAnswer | null>(
    report.lastBlinkTestSession?.gutChecks?.buyerObvious ?? null
  );
  const [proofVisible, setProofVisible] = useState<BlinkGutAnswer | null>(
    report.lastBlinkTestSession?.gutChecks?.proofVisible ?? null
  );

  const rafRef = useRef<number | null>(null);
  const exposureImgRef = useRef<HTMLImageElement | null>(null);

  const slide0 = report.slides[0];

  // Reset imageReady and error state whenever entering exposure stage or retrying decode
  useEffect(() => {
    if (stage !== 'exposure') return;
    setRemainingMs(EXPOSURE_DURATION_MS);
    setImageLoadError(false);
    if (!slide0?.imageDataUrl) {
      setImageReady(true);
      return;
    }
    const imgEl = exposureImgRef.current;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      setImageReady(true);
    } else {
      setImageReady(false);
    }
  }, [stage, slide0?.imageDataUrl, imageRetryKey]);

  // Countdown ONLY while Slide 1 is decoded without error AND document is visible; pause cleanly if hidden
  useEffect(() => {
    if (stage !== 'exposure' || !imageReady || imageLoadError) return;

    let active = true;
    let accumulatedMs = 0;
    let lastTickTime: number | null =
      typeof document !== 'undefined' && document.visibilityState === 'hidden'
        ? null
        : performance.now();

    setPausedHidden(lastTickTime === null);

    const onVisibilityChange = () => {
      if (!active) return;
      if (document.visibilityState === 'hidden') {
        if (lastTickTime !== null) {
          accumulatedMs += Math.max(0, performance.now() - lastTickTime);
          lastTickTime = null;
        }
        setPausedHidden(true);
      } else {
        lastTickTime = performance.now();
        setPausedHidden(false);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);

    const tick = (now: number) => {
      if (!active) return;
      if (document.visibilityState === 'visible') {
        if (lastTickTime === null) {
          lastTickTime = now;
          setPausedHidden(false);
        } else {
          accumulatedMs += Math.max(0, now - lastTickTime);
          lastTickTime = now;
        }
      }
      const left = Math.max(0, EXPOSURE_DURATION_MS - accumulatedMs);
      setRemainingMs(left);
      if (left <= 0) {
        rafRef.current = null;
        setStage('questions');
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [stage, imageReady, imageLoadError]);

  const answersMap: Record<
    'sellsClear' | 'buyerObvious' | 'proofVisible',
    BlinkGutAnswer | null
  > = {
    sellsClear,
    buyerObvious,
    proofVisible,
  };

  const setAnswerForKey = (
    key: 'sellsClear' | 'buyerObvious' | 'proofVisible',
    val: BlinkGutAnswer
  ) => {
    if (key === 'sellsClear') setSellsClear(val);
    else if (key === 'buyerObvious') setBuyerObvious(val);
    else setProofVisible(val);
  };

  const allAnswered = Boolean(sellsClear && buyerObvious && proofVisible);

  const handleRevealVerdict = (e: React.FormEvent) => {
    e.preventDefault();
    const sVal: BlinkGutAnswer = sellsClear ?? 'unsure';
    const bVal: BlinkGutAnswer = buyerObvious ?? 'unsure';
    const pVal: BlinkGutAnswer = proofVisible ?? 'unsure';

    onSaveSession({
      completedAt: new Date().toISOString(),
      userWhatAnswer: `Know what it sells? ${formatGutLabel(sVal)}`,
      userWhoAnswer: `Target buyer obvious? ${formatGutLabel(bVal)}`,
      userWhyAnswer: `Real proof visible? ${formatGutLabel(pVal)}`,
      gutChecks: {
        sellsClear: sVal,
        buyerObvious: bVal,
        proofVisible: pVal,
      },
    });
    setStage('verdict');
  };

  const handleReplay = () => {
    setSellsClear(null);
    setBuyerObvious(null);
    setProofVisible(null);
    setRemainingMs(EXPOSURE_DURATION_MS);
    setStage('exposure');
  };

  const progressPct = Math.max(
    0,
    Math.min(100, (remainingMs / EXPOSURE_DURATION_MS) * 100)
  );
  const secondsDisplay = (remainingMs / 1000).toFixed(2).padStart(5, '0');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="5-Second Blink Test Simulator"
      data-testid="blink-test-modal"
      className="fixed inset-0 z-50 bg-[#F4F4F1]/96 flex flex-col"
    >
      {/* Top Bar: Minimal countdown HUD during 5.00s exposure, standard header otherwise */}
      {stage === 'exposure' ? (
        <div className="relative w-full shrink-0">
          <div className="h-1.5 w-full bg-[#D6D8D6]">
            <div
              data-testid="blink-countdown-bar"
              className="h-full bg-[#944355] transition-none"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="fixed top-4 left-4 z-50">
            <button
              type="button"
              onClick={onClose}
              aria-label="Exit 5-Second Blink Test early"
              className="px-2.5 py-1.5 rounded-[4px] bg-[#F4F4F1]/85 border border-[#ABB1B0] text-[11px] font-mono-tabular text-[#465155] hover:text-[#1F2629] inline-flex items-center gap-1.5"
            >
              <X className="w-3.5 h-3.5" />
              Exit (Esc)
            </button>
          </div>
          <div
            data-testid="blink-countdown-clock"
            className="fixed top-4 right-4 z-50 px-3 py-1.5 rounded-[4px] bg-[#F4F4F1]/92 border border-[#944355]/60 font-mono-tabular text-lg font-bold text-[#944355]"
          >
            {imageLoadError
              ? 'IMAGE ERROR'
              : !imageReady
                ? 'LOADING…'
                : pausedHidden
                  ? `PAUSED ${secondsDisplay}s`
                  : `${secondsDisplay}s`}
          </div>
        </div>
      ) : (
        <header className="h-[52px] px-4 sm:px-6 border-b border-[#D6D8D6] bg-[#FFFFFF] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Timer className="w-4 h-4 text-[#944355] shrink-0" />
            <span className="text-sm font-semibold text-[#1F2629] truncate">
              5-Second Blink Test Simulator
            </span>
            <span className="hidden sm:inline font-mono-tabular text-xs text-[#576266] truncate">
              · {report.assetTitle}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close 5-Second Blink Test"
            className="w-8 h-8 rounded-[4px] border border-[#D6D8D6] hover:border-[#ABB1B0] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>
      )}

      {/* Step 1: Ready Screen */}
      {stage === 'briefing' && (
        <div className="flex-1 flex items-center justify-center p-4 overflow-y-auto">
          <div className="max-w-lg w-full bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-6 space-y-5">
            <div className="space-y-2">
              <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.08em] text-[#944355]">
                Step 1 · Cold Visitor Protocol
              </p>
              <h2 className="text-xl font-semibold text-[#1F2629]">
                Can a distracted stranger decode Slide 1 in 5.00 seconds?
              </h2>
              <p className="text-sm text-[#465155] leading-relaxed">
                Slide 1 appears completely unannotated for exactly{' '}
                <span className="font-mono-tabular text-[#1F2629] font-semibold">
                  5.00 seconds
                </span>
                , then instantly blurs out. Tap 3 rapid gut-check answers and compare your reaction against our Cold Visitor AI verdict.
              </p>
            </div>

            <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3.5 space-y-1.5 text-xs text-[#465155]">
              <p className="font-mono-tabular text-[11px] text-[#1F2629] uppercase">
                Protocol Sequence
              </p>
              <p>1. Zero pins, zero highlights, zero hints for 5.00 seconds.</p>
              <p>2. At 0.00s, Slide 1 blurs heavily so copy cannot be re-read.</p>
              <p>3. Answer 3 Yes/No/Unsure gut checks, then reveal the Cold Visitor verdict.</p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setStage('exposure')}
                data-testid="start-blink-btn"
                className="flex-1 py-3 px-4 rounded-[4px] bg-[#944355] hover:bg-[#9B3748] text-[#F4F4F1] text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors"
              >
                START 5-SECOND BLINK
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-3 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-xs font-medium text-[#465155] hover:text-[#1F2629]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Unannotated 5.00s Exposure */}
      {stage === 'exposure' && (
        <div
          data-testid="blink-exposure-stage"
          className="flex-1 flex items-center justify-center p-4 sm:p-8 overflow-hidden"
        >
          {slide0?.imageDataUrl ? (
            imageLoadError ? (
              <div
                role="alert"
                data-testid="blink-image-error"
                className="max-w-md w-full bg-[#FFFFFF] border border-[#A93124]/45 rounded-[6px] p-6 text-center space-y-4"
              >
                <AlertTriangle className="w-8 h-8 text-[#A93124] mx-auto" />
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-[#1F2629]">
                    Slide 1 Image Failed to Decode
                  </h2>
                  <p className="text-xs text-[#465155] leading-relaxed">
                    The 5-second countdown was paused because Slide 1&apos;s image could not be rendered cleanly.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setImageLoadError(false);
                      setImageReady(false);
                      setImageRetryKey((k) => k + 1);
                    }}
                    className="px-4 py-2 rounded-[4px] bg-[#1F2629] hover:bg-[#354348] text-[#F4F4F1] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retry Image
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-xs font-medium text-[#1F2629]"
                  >
                    Back to Theatre
                  </button>
                </div>
              </div>
            ) : (
              <img
                key={imageRetryKey}
                ref={exposureImgRef}
                src={slide0.imageDataUrl}
                alt="Slide 1 unannotated exposure"
                referrerPolicy="no-referrer"
                onLoad={() => {
                  setImageLoadError(false);
                  setImageReady(true);
                }}
                onError={() => {
                  setImageReady(false);
                  setImageLoadError(true);
                }}
                className="max-w-full max-h-[84vh] w-auto h-auto object-contain rounded-[4px] border border-[#D6D8D6]"
              />
            )
          ) : (
            <div className="max-w-[760px] w-full bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-8 space-y-4">
              <p className="font-mono-tabular text-xs text-[#576266] uppercase">
                {slide0?.label ?? 'Section 01'}
              </p>
              <p className="text-lg sm:text-xl leading-relaxed text-[#1F2629] whitespace-pre-wrap">
                {slide0?.extractedText}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Instant Heavy Blur + 3 Yes/No/Unsure Gut-Check Buttons */}
      {stage === 'questions' && (
        <div
          data-testid="blink-questions-stage"
          className="relative flex-1 flex items-center justify-center p-4 overflow-y-auto"
        >
          {/* Heavily blurred unreadable Slide 1 behind gut-check card */}
          <div
            aria-hidden="true"
            data-testid="blink-blurred-backdrop"
            className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none select-none"
          >
            {slide0?.imageDataUrl ? (
              <img
                src={slide0.imageDataUrl}
                alt=""
                className="max-w-[85%] max-h-[80%] object-contain"
                style={{ filter: 'blur(26px) brightness(0.28)' }}
              />
            ) : (
              <div
                className="max-w-[720px] p-8 text-lg text-[#1F2629]"
                style={{ filter: 'blur(24px) brightness(0.28)' }}
              >
                {slide0?.extractedText}
              </div>
            )}
          </div>

          <form
            onSubmit={handleRevealVerdict}
            className="relative z-10 max-w-lg w-full bg-[#FFFFFF] border border-[#ABB1B0] rounded-[6px] p-5 sm:p-6 space-y-4 shadow-[0_12px_32px_rgba(0,0,0,0.75)]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#944355]">
                <EyeOff className="w-4 h-4" />
                <span className="font-mono-tabular text-xs font-bold uppercase tracking-wider">
                  00.00s — Slide Blurred
                </span>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#576266]">
                STEP 3 OF 4
              </span>
            </div>

            <div>
              <h2 className="text-lg font-semibold text-[#1F2629]">
                5-Second Gut-Check
              </h2>
              <p className="text-xs text-[#465155] mt-0.5">
                Answer honestly from your 5-second glance—don&apos;t overthink it.
              </p>
            </div>

            <div className="space-y-3">
              {GUT_CHECK_QUESTIONS.map((q, idx) => {
                const selected = answersMap[q.key];
                return (
                  <div
                    key={q.key}
                    className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3 space-y-2.5"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[#1F2629]">
                        <span className="font-mono-tabular text-xs text-[#576266] mr-1.5">
                          0{idx + 1}.
                        </span>
                        {q.prompt}
                      </p>
                      <p className="text-[11px] text-[#576266] mt-0.5">
                        {q.sublabel}
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label={q.prompt}
                      className="grid grid-cols-3 gap-2"
                    >
                      {ANSWER_OPTIONS.map((opt) => {
                        const isActive = selected === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={isActive}
                            data-testid={`blink-q-${q.key}-${opt.value}`}
                            onClick={() => setAnswerForKey(q.key, opt.value)}
                            className={`py-2 px-3 rounded-[4px] border font-mono-tabular text-xs font-bold transition-colors ${
                              isActive
                                ? opt.activeClass
                                : 'bg-[#FFFFFF] border-[#D6D8D6] text-[#465155] hover:text-[#1F2629] hover:border-[#ABB1B0]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="submit"
              data-testid="blink-reveal-verdict-btn"
              className={`w-full py-2.5 px-4 rounded-[4px] text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors ${
                allAnswered
                  ? 'bg-[#1F2629] hover:bg-[#354348] text-[#F4F4F1]'
                  : 'bg-[#EBEDEB] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-[#1F2629]'
              }`}
            >
              {allAnswered ? 'Reveal Cold Visitor Verdict' : 'Reveal Verdict Anyway'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Step 4: Side-by-Side Reality Check */}
      {stage === 'verdict' && (
        <div
          data-testid="blink-verdict-stage"
          className="flex-1 overflow-y-auto p-4 sm:p-6"
        >
          <div className="max-w-4xl mx-auto space-y-4">
            {/* Top AI Score Banner */}
            <div className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {report.blinkTestVerdict.passed ? (
                    <CheckCircle2 className="w-5 h-5 text-[#276748]" />
                  ) : (
                    <XCircle className="w-5 h-5 text-[#A93124]" />
                  )}
                  <span
                    className={`font-mono-tabular text-xs font-bold uppercase tracking-wider ${
                      report.blinkTestVerdict.passed
                        ? 'text-[#276748]'
                        : 'text-[#A93124]'
                    }`}
                  >
                    {report.blinkTestVerdict.passed
                      ? 'PASSED 5-SECOND BLINK TEST'
                      : 'FAILED 5-SECOND BLINK TEST'}
                  </span>
                </div>
                <p className="text-sm text-[#1F2629] max-w-2xl">
                  “{report.blinkTestVerdict.coldVisitorVerdict}”
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <p className="font-mono-tabular text-[11px] text-[#465155] uppercase">
                  Cold Visitor AI Score
                </p>
                <p
                  className="font-mono-tabular text-3xl font-bold"
                  style={{ color: getScoreColor(report.personas.visitor.score) }}
                >
                  {report.personas.visitor.score}/100
                </p>
              </div>
            </div>

            {/* Side-by-Side Comparison */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-4 space-y-3">
                <h3 className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#465155]">
                  Your 5-Second Gut-Check
                </h3>
                <div className="space-y-2.5 text-sm">
                  {GUT_CHECK_QUESTIONS.map((q) => {
                    const ans = answersMap[q.key];
                    return (
                      <div
                        key={q.key}
                        className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3 flex items-center justify-between gap-3"
                      >
                        <span className="text-xs font-medium text-[#424E53]">
                          {q.prompt}
                        </span>
                        <span
                          className="font-mono-tabular text-xs font-bold uppercase px-2 py-0.5 rounded-[3px] bg-[#FFFFFF] border border-[#D6D8D6]"
                          style={{ color: getGutColor(ans) }}
                        >
                          {formatGutLabel(ans)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#944355]/35 rounded-[6px] p-4 space-y-3">
                <h3 className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#944355]">
                  Hostile Cold Visitor AI Impression
                </h3>
                <div className="space-y-2.5 text-sm">
                  <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3">
                    <p className="font-mono-tabular text-[10px] text-[#576266] uppercase">
                      AI Guess — What it sells
                    </p>
                    <p className="text-[#1F2629] text-xs mt-1 leading-relaxed">
                      {report.blinkTestVerdict.whatIsItGuess}
                    </p>
                  </div>
                  <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3">
                    <p className="font-mono-tabular text-[10px] text-[#576266] uppercase">
                      AI Guess — Target buyer
                    </p>
                    <p className="text-[#1F2629] text-xs mt-1 leading-relaxed">
                      {report.blinkTestVerdict.whoIsItForGuess}
                    </p>
                  </div>
                  <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-3">
                    <p className="font-mono-tabular text-[10px] text-[#576266] uppercase">
                      AI Guess — Proof &amp; urgency
                    </p>
                    <p className="text-[#1F2629] text-xs mt-1 leading-relaxed">
                      {report.blinkTestVerdict.whyCareGuess}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Clickable Top Confusion Pins */}
            <div className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-4 space-y-2.5">
              <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#465155]">
                Top Confusion Pins on Slide 1 (Click to Inspect)
              </p>
              {(() => {
                const matchedConfusionPins = report.blinkTestVerdict.topConfusionPinIds
                  .map((pinId) =>
                    report.pins.find((p) => p.id === pinId && p.slideIndex === 0)
                  )
                  .filter((p): p is NonNullable<typeof p> => Boolean(p));

                if (matchedConfusionPins.length === 0) {
                  return (
                    <p className="text-xs text-[#465155]">
                      No specific Slide 1 confusion pins were flagged in this verdict.
                    </p>
                  );
                }

                return (
                  <div className="flex flex-wrap gap-2">
                    {matchedConfusionPins.map((pin) => (
                      <button
                        key={pin.id}
                        type="button"
                        onClick={() => {
                          onSelectPin(pin.id);
                          onClose();
                        }}
                        className="px-3 py-2 rounded-[4px] bg-[#A93124]/12 border border-[#A93124]/35 hover:bg-[#A93124]/20 text-left inline-flex items-center gap-2 transition-colors"
                      >
                        <span className="font-mono-tabular text-xs font-bold text-[#A93124]">
                          {pin.id}
                        </span>
                        <span className="text-xs text-[#1F2629]">{pin.title}</span>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={handleReplay}
                data-testid="blink-replay-btn"
                className="px-4 py-2 rounded-[4px] bg-[#EBEDEB] border border-[#ABB1B0] text-xs font-medium text-[#1F2629] hover:bg-[#DCE4E6] inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Replay
              </button>
              <button
                type="button"
                onClick={onClose}
                data-testid="blink-back-theatre-btn"
                className="px-4 py-2 rounded-[4px] bg-[#1F2629] hover:bg-[#354348] text-[#F4F4F1] text-xs font-semibold"
              >
                Back to Theatre
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

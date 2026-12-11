import React, { useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  KeyRound,
  Lock,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { MONETIZATION_CONFIG } from '../config/appConfig';
import type { AppGateState } from '../types/audit';

interface PricingGateModalProps {
  gateState: AppGateState;
  triggeredByLimit: boolean;
  onUnlockPro: (token: string, used: number, limit: number) => void;
  onClose: () => void;
}

export const PricingGateModal: React.FC<PricingGateModalProps> = ({
  gateState,
  triggeredByLimit,
  onUnlockPro,
  onClose,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(triggeredByLimit);
  const [codeInput, setCodeInput] = useState('');
  const [proConfigured, setProConfigured] = useState<boolean>(gateState.proConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeSuccess, setCodeSuccess] = useState<string | null>(null);

  const remaining = Math.max(
    0,
    gateState.freeTeardownLimit - gateState.freeTeardownsUsed
  );

  useEffect(() => {
    setProConfigured(gateState.proConfigured);
  }, [gateState.proConfigured]);

  useEffect(() => {
    if (!settingsOpen) return;
    let active = true;
    fetch('/api/pro-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && typeof data.configured === 'boolean') {
          setProConfigured(data.configured);
        }
      })
      .catch(() => {
        // Non-blocking status check
      });
    return () => {
      active = false;
    };
  }, [settingsOpen]);

  const handleSubmitAccessCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = codeInput.trim();
    if (trimmed.length < 6) {
      setCodeError('Enter a Pro access code (minimum 6 characters).');
      return;
    }

    setSubmitting(true);
    setCodeError(null);
    setCodeSuccess(null);

    try {
      const resp = await fetch('/api/unlock-pro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmed }),
      });
      const data = await resp.json().catch(() => ({}));
      if (typeof data.proConfigured === 'boolean') {
        setProConfigured(data.proConfigured);
      }
      if (!resp.ok || !data.unlocked || typeof data.token !== 'string') {
        setCodeError(
          typeof data.error === 'string'
            ? data.error
            : 'Invalid Pro access code.'
        );
        return;
      }

      setCodeInput('');
      setCodeSuccess('Paid pass active for this session.');
      onUnlockPro(data.token, data.used, data.limit);
    } catch {
      setCodeError('Could not reach verification server. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  const { pack, pro } = MONETIZATION_CONFIG.offers;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="DECKSURGEON Credits and Plans"
      className="fixed inset-0 z-50 bg-[#F4F4F1]/88 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="max-w-2xl w-full bg-[#FFFFFF] border border-[#ABB1B0] rounded-[6px] shadow-[0_8px_24px_rgba(0,0,0,0.65)] overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[#D6D8D6] flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              {gateState.proUnlocked ? (
                <ShieldCheck className="w-4 h-4 text-[#276748] shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-[#81520C] shrink-0" />
              )}
              <span
                className={`font-mono-tabular text-[11px] font-semibold uppercase tracking-wider ${
                  gateState.proUnlocked ? 'text-[#276748]' : 'text-[#81520C]'
                }`}
              >
                {gateState.proUnlocked
                  ? ('Paid pass · ' + remaining + ' of ' + gateState.freeTeardownLimit + ' audit starts left')
                  : !gateState.serverEnforcedGate
                    ? 'Lab Mode Active — Unlimited Audits Unlocked'
                    : triggeredByLimit || remaining === 0
                      ? 'Activate a paid pass to start a live audit'
                      : `Free Tier: ${remaining}/${gateState.freeTeardownLimit} Live Audits Remaining`}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-[#1F2629]">
              Choose an audit plan
            </h2>
            <p className="text-xs text-[#465155]">
              Demos, saved reports and PDF exports are unlimited. Paid starts count when sent to Gemini, including cancellations and provider failures. An automatic validation retry is included.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pricing dialog"
            className="w-8 h-8 rounded-[4px] hover:bg-[#EBEDEB] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Offer 1: $29 — 5 Deep Teardowns (One-Time Pack) */}
          <div className="bg-[#F7F7F4] border border-[#D6D8D6] rounded-[4px] p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div>
                <p className="font-mono-tabular text-[11px] text-[#465155] uppercase">
                  One-Time Pack
                </p>
                <h3 className="text-base font-semibold text-[#1F2629] mt-0.5">
                  {pack.title}
                </h3>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono-tabular text-3xl font-bold text-[#1F2629]">
                  {pack.priceLabel}
                </span>
                <span className="text-xs text-[#576266]">
                  {pack.cadenceLabel}
                </span>
              </div>
              <ul className="space-y-2 text-xs text-[#465155]">
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[#276748] shrink-0" />
                  <span>5 Deep Forensic multimodal audits (up to 20 slides)</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[#276748] shrink-0" />
                  <span>5 single-block rewrite starts</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[#276748] shrink-0" />
                  <span>White-Paper Executive PDF &amp; Markdown exports</span>
                </li>
              </ul>
            </div>

            <a
              href={pack.checkoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 px-3 rounded-[4px] bg-[#EBEDEB] hover:bg-[#DCE4E6] border border-[#ABB1B0] text-xs font-semibold text-[#1F2629] inline-flex items-center justify-center gap-1.5 transition-colors text-center"
            >
              <span>{pack.ctaLabel}</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            </a>
          </div>

          {/* Offer 2: $29/month — 20 starts */}
          <div className="bg-[#F7F7F4] border border-[#324E5B]/50 rounded-[4px] p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div>
                <p className="font-mono-tabular text-[11px] text-[#324E5B] uppercase">
                  For Agencies &amp; Growth Teams
                </p>
                <h3 className="text-base font-semibold text-[#1F2629] mt-0.5">
                  {pro.title}
                </h3>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono-tabular text-3xl font-bold text-[#1F2629]">
                  {pro.priceLabel}
                </span>
                <span className="text-xs text-[#576266]">
                  {pro.cadenceLabel}
                </span>
              </div>
              <ul className="space-y-2 text-xs text-[#465155]">
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[#276748] shrink-0" />
                  <span>20 new audit starts per paid month</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[#276748] shrink-0" />
                  <span>20 single-block rewrite starts per paid month</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[#276748] shrink-0" />
                  <span>Unlimited saved-report access and PDF exports</span>
                </li>
              </ul>
            </div>

            <a
              href={pro.checkoutUrl || undefined}
              aria-disabled={!pro.checkoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 px-3 rounded-[4px] bg-[#1F2629] hover:bg-[#354348] text-[#F4F4F1] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors text-center"
            >
              <span>{pro.checkoutUrl ? pro.ctaLabel : 'Checkout coming soon'}</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            </a>
          </div>
        </div>

        {/* Settings & Server-Verified Pro Access Code Footer */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#F7F7F4] border-t border-[#D6D8D6] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              aria-expanded={settingsOpen}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#465155] hover:text-[#1F2629] transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-[#324E5B]" />
              <span>Settings &amp; Pro Access Code</span>
            </button>

            <span className="font-mono-tabular text-[10px] uppercase text-[#576266]">
              {gateState.serverEnforcedGate
                ? 'SERVER GATE: ENFORCED'
                : 'SERVER GATE: LAB UNLIMITED'}
            </span>
          </div>

          {settingsOpen && (
            <div className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[4px] p-3.5 space-y-2.5">
              <div className="flex items-start gap-2">
                <KeyRound className="w-4 h-4 text-[#324E5B] shrink-0 mt-0.5" />
                <div className="text-xs text-[#465155] space-y-0.5">
                  <p className="font-semibold text-[#1F2629]">
                    Server-Verified Pro Access Code
                  </p>
                  <p>
                    {proConfigured
                      ? 'Paste the access pass issued for your paid period.'
                      : 'Paid access has not been configured on this server.'}
                  </p>
                </div>
              </div>

              <form
                onSubmit={handleSubmitAccessCode}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
              >
                <input
                  type="password"
                  value={codeInput}
                  disabled={!proConfigured || submitting}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder={
                    proConfigured
                      ? 'Enter Pro access code...'
                      : 'Paid access unavailable'
                  }
                  aria-label="Pro access code"
                  autoComplete="off"
                  className="flex-1 bg-[#F7F7F4] border border-[#ABB1B0] focus:border-[#324E5B] rounded-[4px] px-3 py-2 text-xs text-[#1F2629] placeholder-[#576266] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!proConfigured || submitting}
                  className="px-4 py-2 rounded-[4px] bg-[#324E5B] hover:bg-[#7DD3FC] text-[#F4F4F1] text-xs font-bold transition-colors disabled:opacity-45 whitespace-nowrap"
                >
                  {submitting ? 'Verifying...' : 'Unlock Pro'}
                </button>
              </form>

              {codeError && (
                <p role="alert" className="text-xs text-[#A93124]">
                  {codeError}
                </p>
              )}
              {codeSuccess && (
                <p role="status" className="text-xs text-[#276748]">
                  {codeSuccess}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

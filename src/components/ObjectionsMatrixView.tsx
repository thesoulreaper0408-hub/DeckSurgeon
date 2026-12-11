import React, { useEffect, useRef, useState } from 'react';
import { Code2, Copy } from 'lucide-react';
import type { AuditReport } from '../types/audit';
import { PERSONA_META } from '../config/appConfig';
import { generateFaqMarkdown, generateSafeFaqHtml } from '../utils/forensicLogic';
import { copyTextToClipboard } from '../utils/exportHelpers';

interface ObjectionsMatrixViewProps {
  report: AuditReport;
  onToggleProofAsset: (objectionId: string) => void;
  onShowToast: (type: 'success' | 'warning' | 'error' | 'info', message: string) => void;
}

export const ObjectionsMatrixView: React.FC<ObjectionsMatrixViewProps> = ({
  report,
  onToggleProofAsset,
  onShowToast,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const sortedObjections = [...report.objections].sort(
    (a, b) => a.rank - b.rank
  );

  const completedCount = sortedObjections.filter(
    (o) => o.proofAssetCompleted
  ).length;
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async (key: string, text: string, label: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      setCopiedKey(key);
      onShowToast('success', `Copied ${label}.`);
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedKey((c) => (c === key ? null : c));
      }, 1800);
    } else {
      onShowToast('error', 'Clipboard write failed.');
    }
  };

  return (
    <main className="ds-report-view desk-checklist max-w-[1440px] mx-auto px-3 sm:px-5">
      <header className="desk-check-head"><div>
        <h1 className="ds-section-title">Proof checklist</h1>
        <p aria-live="polite">{completedCount} of {sortedObjections.length} evidence items ready</p>
      </div>
      <div className="desk-copy-actions">
        <button onClick={() => handleCopy('faq-md', generateFaqMarkdown(report), 'FAQ as Markdown')}><Copy size={15}/>{copiedKey === 'faq-md' ? 'Copied' : 'Copy FAQ'}</button>
        <button onClick={() => handleCopy('faq-html', generateSafeFaqHtml(report), 'FAQ as HTML')}><Code2 size={16}/>{copiedKey === 'faq-html' ? 'Copied' : 'Copy HTML'}</button>
      </div></header>
      <ol className="desk-evidence">
        {sortedObjections.map(obj => <li key={obj.id}>
          <label className="desk-evidence-item"><input type="checkbox" checked={obj.proofAssetCompleted} onChange={() => onToggleProofAsset(obj.id)} />
            <span><strong>{obj.objectionTitle}</strong><span>{obj.missingProofAsset}</span></span>
          </label>
          <details><summary>Buyer objection &amp; response</summary>
            <div className="desk-evidence-detail">
              <div><h2>{PERSONA_META[obj.persona].shortLabel} · estimated risk {obj.killProbabilityPct}%</h2><blockquote>“{obj.prospectInnerMonologue}”</blockquote></div>
              {([['Suggested answer',obj.faqAnswerBlock],['Guarantee',obj.riskReversalGuarantee]] as const).map(([label,copy]) =>
                <div key={label}><h2>{label}</h2><p>{copy}</p>
                  <button type="button" onClick={() => handleCopy(obj.id + label, copy, label)}><Copy size={14}/>{copiedKey === obj.id + label ? 'Copied' : 'Copy ' + label.toLowerCase()}</button>
                </div>)}
            </div>
          </details>
        </li>)}
      </ol>
    </main>
  );
};

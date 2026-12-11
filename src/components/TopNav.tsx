import { AudioLines, BookOpen, FolderOpen, Keyboard, Plus, VolumeX } from 'lucide-react';
import type { AppGateState, AppView, AuditReport } from '../types/audit';

interface TopNavProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  activeAudit: AuditReport | null;
  savingVault?: boolean;
  gateState: AppGateState;
  onOpenShortcuts: () => void;
  onOpenPricing: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
}

const reportViews = [
  ['theatre', 'Findings'], ['surgery', 'Rewrites'], ['objections', 'Proof checklist'],
] as const;

export function TopNav({ activeView, onSelectView, activeAudit, savingVault, gateState,
  onOpenShortcuts, onOpenPricing, soundEnabled, onToggleSound }: TopNavProps) {
  const inReport = reportViews.some(([id]) => id === activeView);
  const credits = Math.max(0, gateState.freeTeardownLimit - gateState.freeTeardownsUsed);
  const plan = gateState.proUnlocked ? 'Pro' : gateState.serverEnforcedGate ? credits + ' credits' : 'Plans';
  const navButton = (view: AppView, label: string, icon?: React.ReactNode) => (
    <button key={view} type="button" aria-current={activeView === view ? 'page' : undefined}
      onClick={() => onSelectView(view)}>{icon}{label}</button>
  );
  return (
    <header className="ds-header">
      <div className="ds-bar">
        <button type="button" className="ds-brand" onClick={() => onSelectView('home')} aria-label="DeckSurgeon home" aria-current={activeView === 'home' ? 'page' : undefined}>
          <span className="ds-mark" aria-hidden="true"></span>
          <span className="ds-brand-name">DeckSurgeon<span className="ds-brand-purpose">Pitch &amp; copy review</span></span>
        </button>
        <nav className="ds-nav" aria-label="Workspace">
          {navButton('intake', 'New audit', <Plus size={16}/>)}
          {navButton('vault', 'Saved reports', <FolderOpen size={16}/>)}
          {activeAudit && !inReport && navButton('theatre', 'Open report', <BookOpen size={16}/>)}
        </nav>
        <div className="ds-tools">
          <button type="button" aria-label="Interface sound" aria-pressed={soundEnabled}
            title={soundEnabled ? 'Mute interface sound' : 'Enable interface sound'} onClick={onToggleSound}>
            {soundEnabled ? <AudioLines size={17}/> : <VolumeX size={17}/>}
            <span className="ds-sound-label">Sound {soundEnabled ? 'on' : 'off'}</span>
          </button>
          <button type="button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onClick={onOpenShortcuts}><Keyboard size={17}/></button>
          <button type="button" className="ds-plans" title="Plans and audit credits" onClick={onOpenPricing}>{plan}</button>
        </div>
      </div>
      {inReport && activeAudit && <div className="ds-reportbar"><div>
        <span className="ds-reportname" title={activeAudit.assetTitle}>{activeAudit.assetTitle}</span>
        <nav aria-label="Report sections">{reportViews.map(([id, label]) => navButton(id, label))}</nav>
      </div></div>}
      {savingVault && <span role="status" data-testid="vault-saving-indicator" className="ds-saving">Saving…</span>}
    </header>
  );
}

import type { AppView } from '../types/audit';

export function parseAppLocation(search: string) {
  const params = new URLSearchParams(search);
  const rawAuditId = params.get('audit')?.trim() ?? '';
  const auditId = rawAuditId || null;
  const autostart = params.get('autostart') === '1';
  const tab = params.get('view');
  let view: AppView = 'home';
  if (auditId) view = tab === 'surgery' || tab === 'objections' ? tab : 'theatre';
  else if (autostart) view = 'theatre';
  else if (tab === 'intake' || tab === 'vault') view = tab;
  return { view, auditId, autostart };
}

export function buildAppLocationUrl(currentHref: string, view: AppView, auditId?: string | null): string | null {
  const url = new URL(currentHref);
  url.searchParams.delete('view');
  url.searchParams.delete('autostart');
  url.searchParams.delete('audit');
  if (view === 'theatre' || view === 'surgery' || view === 'objections') {
    if (!auditId) return null;
    url.searchParams.set('audit', auditId);
    if (view !== 'theatre') url.searchParams.set('view', view);
  } else if (view !== 'home') {
    url.searchParams.set('view', view);
  }
  return url.href;
}

export function readAppLocation() {
  return parseAppLocation(window.location.search);
}

export function writeAppLocation(view: AppView, auditId?: string | null, replace = false) {
  try {
    const nextHref = buildAppLocationUrl(window.location.href, view, auditId);
    if (!nextHref || nextHref === window.location.href) return;
    if (replace) window.history.replaceState(window.history.state, '', nextHref);
    else window.history.pushState(null, '', nextHref);
  } catch {
    // Embedded previews may disallow history changes. The in-page navigation still works.
  }
}

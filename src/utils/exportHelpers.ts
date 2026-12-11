import type { AuditReport } from '../types/audit';
import {
  createRestorableReportExport,
  generateFullPlaybookMarkdown,
  sanitizeFilename,
} from './forensicLogic';

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadMarkdownPlaybook(report: AuditReport): void {
  const md = generateFullPlaybookMarkdown(report);
  const filename = `${sanitizeFilename(report.assetTitle)}-decksurgeon-playbook.md`;
  triggerFileDownload(md, filename, 'text/markdown;charset=utf-8');
}

export function downloadPortableSnapshot(report: AuditReport): {
  format: 'DECKSURGEON_SNAPSHOT' | 'DECKSURGEON_VAULT_BACKUP';
  byteLength: number;
  filename: string;
} {
  const exported = createRestorableReportExport(report);
  triggerFileDownload(exported.json, exported.filename, 'application/json;charset=utf-8');
  return {
    format: exported.format,
    byteLength: exported.byteLength,
    filename: exported.filename,
  };
}

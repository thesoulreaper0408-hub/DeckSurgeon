import { useCallback, useEffect, useRef, useState } from 'react';

const key = 'decksurgeon.uiSound';
type Cue = 'select' | 'complete';

export function useUiSound() {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(key) === 'on'; } catch { return false; }
  });
  const preference = useRef(enabled);
  const context = useRef<AudioContext | null>(null);
  const lastCue = useRef(-Infinity);

  const unlock = useCallback(() => {
    if (!preference.current) return;
    try {
      const Audio = window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      const ctx = context.current ??= new Audio();
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      return ctx;
    } catch { return; }
  }, []);

  const play = useCallback((cue: Cue) => {
    if (!preference.current) return;
    const ctx = context.current;
    if (!ctx || ctx.state !== 'running') return;
    if (cue === 'select' && performance.now() - lastCue.current < 65) return;
    lastCue.current = performance.now();
    const notes = cue === 'complete' ? [523.25, 783.99] : [440];
    notes.forEach((hz, index) => {
      const start = ctx.currentTime + index * 0.08;
      const end = start + (cue === 'complete' ? 0.15 : 0.09);
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      tone.type = 'sine';
      tone.frequency.setValueAtTime(hz, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.075, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      tone.connect(gain).connect(ctx.destination);
      tone.onended = () => { tone.disconnect(); gain.disconnect(); };
      tone.start(start);
      tone.stop(end);
    });
  }, []);

  useEffect(() => {
    const wake = () => { unlock(); };
    document.addEventListener('pointerdown', wake, true);
    document.addEventListener('keydown', wake, true);
    return () => {
      document.removeEventListener('pointerdown', wake, true);
      document.removeEventListener('keydown', wake, true);
      const ctx = context.current;
      context.current = null;
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [unlock]);

  const toggle = useCallback(() => {
    const next = !preference.current;
    preference.current = next;
    setEnabled(next);
    try { localStorage.setItem(key, next ? 'on' : 'off'); } catch { /* Session preference still works. */ }
    if (next) {
      const ctx = unlock();
      if (ctx) void ctx.resume().then(() => play('complete')).catch(() => {});
    } else {
      const ctx = context.current;
      context.current = null;
      if (ctx) void ctx.close().catch(() => {});
    }
  }, [play, unlock]);
  return { enabled, toggle, play };
}

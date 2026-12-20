import { useEffect, useMemo, useRef, useState } from 'react';
import { useAllPromptRuns } from '../lib/queries';
import type { PromptApproval, PromptRun } from '../lib/types';
import { useStreamEvent } from './stream';

export type Waiting = { run: PromptRun; approval: PromptApproval };

/**
 * Every tool call waiting for the user's answer, in any session, oldest first. Loads the runs the daemon remembers once,
 * then follows `prompt_run` stream updates, so it is right on any screen and after a reload.
 */
export function useWaitingApprovals(): Waiting[] {
  const loaded = useAllPromptRuns();
  const [live, setLive] = useState<ReadonlyMap<string, PromptRun>>(new Map());
  useStreamEvent((ev) => {
    if (ev.type !== 'prompt_run') return;
    setLive((cur) => {
      const was = cur.get(ev.run.id);
      // Only a change in what is waiting matters here; skip the many updates that carry none.
      if (was && was.status === ev.run.status && sameIds(was.approvals, ev.run.approvals)) return cur;
      return new Map(cur).set(ev.run.id, ev.run);
    });
  });
  return useMemo(() => {
    const runs = new Map<string, PromptRun>();
    for (const r of loaded.data ?? []) runs.set(r.id, r);
    for (const [id, r] of live) runs.set(id, r);
    const out: Waiting[] = [];
    for (const r of runs.values()) if (r.status === 'running') for (const a of r.approvals) out.push({ run: r, approval: a });
    return out.sort((x, y) => x.approval.at - y.approval.at);
  }, [loaded.data, live]);
}

function sameIds(a: PromptApproval[], b: PromptApproval[]): boolean {
  return a.length === b.length && a.every((x, i) => x.id === b[i]?.id);
}

/** Keeps "(n) " in front of the tab title while n approvals wait, whoever sets the title. */
export function useTitleCount(n: number): void {
  useEffect(() => {
    const strip = (t: string) => t.replace(/^\(\d+\) /, '');
    const apply = () => {
      const want = n > 0 ? `(${n}) ${strip(document.title)}` : strip(document.title);
      if (document.title !== want) document.title = want;
    };
    apply();
    const el = document.querySelector('title');
    if (!el || typeof MutationObserver === 'undefined') return () => undefined;
    const mo = new MutationObserver(apply);
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    return () => {
      mo.disconnect();
      document.title = strip(document.title);
    };
  }, [n]);
}

/** Calls fn once for each approval that starts waiting after the page loaded (not for those already waiting then). */
export function useNewApprovals(waiting: Waiting[], ready: boolean, fn: (w: Waiting) => void): void {
  const seen = useRef<Set<string> | null>(null);
  const cb = useRef(fn);
  useEffect(() => {
    cb.current = fn;
  });
  useEffect(() => {
    if (!ready) return;
    if (seen.current === null) {
      seen.current = new Set(waiting.map((w) => w.approval.id));
      return;
    }
    for (const w of waiting) {
      if (seen.current.has(w.approval.id)) continue;
      seen.current.add(w.approval.id);
      cb.current(w);
    }
  }, [waiting, ready]);
}

/** A soft two-note chime, made on the spot (no sound file, nothing fetched). */
export function chime(): void {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  try {
    const ctx = new Ctx();
    const at = ctx.currentTime;
    [660, 880].forEach((hz, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, at + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.12, at + i * 0.14 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.14 + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(at + i * 0.14);
      o.stop(at + i * 0.14 + 0.4);
    });
    window.setTimeout(() => void ctx.close(), 1000);
  } catch {
    // Audio blocked until the user interacts with the page: stay quiet.
  }
}

/** Whether desktop notifications can be shown, and the browser's answer so far. */
export function notifyPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

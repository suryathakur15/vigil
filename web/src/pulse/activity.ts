import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { projectName } from '../lib/format';
import { summarizeToolCall } from '../lib/toolSummary';
import type { Message, Session } from '../lib/types';

export type Activity = { label: string; detail: string; tone: 'working' | 'thinking' | 'waiting' | 'error' };

/** Enough to get past trailing blank or system-only messages. */
const TAIL = 20;

/** Describe what a session is doing from its most recent messages. */
export function describeActivity(messages: Message[]): Activity | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m) continue;
    for (let j = m.parts.length - 1; j >= 0; j--) {
      const p = m.parts[j];
      if (!p) continue;
      if (p.kind === 'tool_result') {
        return p.is_error
          ? { label: 'hit an error', detail: p.tool_name ?? '', tone: 'error' }
          : { label: 'reading a result', detail: p.tool_name ?? '', tone: 'working' };
      }
      if (p.kind === 'tool_call') {
        const sum = summarizeToolCall(p.tool_name ?? 'tool', p.tool_input);
        const target = sum.isPath ? projectName(sum.summary) : sum.summary;
        return { label: sum.verb, detail: target, tone: 'working' };
      }
      if (p.kind === 'thinking') return { label: 'thinking', detail: '', tone: 'thinking' };
      if (p.kind === 'text' && p.text.trim() !== '') {
        return m.role === 'user'
          ? { label: 'reading your prompt', detail: '', tone: 'thinking' }
          : { label: 'waiting for you', detail: '', tone: 'waiting' };
      }
    }
  }
  return null;
}

/**
 * Latest activity for a live session, from the last few messages
 * (`?tail=`), so it works for a session of any length. Refetched whenever
 * the session grows.
 */
export function useActivity(session: Pick<Session, 'id' | 'message_count'>, enabled: boolean): Activity | null {
  const q = useQuery({
    queryKey: ['activity', session.id, session.message_count],
    queryFn: ({ signal }) => api.tail(session.id, TAIL, signal),
    enabled,
    staleTime: 60_000,
    retry: false,
    // Keep the previous line on screen while the next tail loads.
    placeholderData: keepPreviousData,
  });
  return q.data ? describeActivity(q.data) : null;
}

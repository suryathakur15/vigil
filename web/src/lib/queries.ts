/** TanStack Query hooks. Keys are `[area, ...]` so SSE can invalidate by area (see sse.ts). */
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { api } from './api';
import { invalidateCosts } from './sse';
import type { Fact, LaunchRequest, Message, Page, PriceEntry, PromptAnswer, PromptRequest, RangeFilters, Session, SessionFilters } from './types';

export const LIVE_WINDOW_MS = 5 * 60_000;
export const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The API has no "active" flag, so a session counts as live when it changed recently. */
export function isLive(s: Pick<Session, 'last_at'>, now: number = Date.now()): boolean {
  return now - s.last_at < LIVE_WINDOW_MS;
}

export const useHealth = () =>
  useQuery({ queryKey: ['health'], queryFn: ({ signal }) => api.health(signal), refetchInterval: 30_000 });

export function useSessionsInfinite(filters: SessionFilters, limit = 100) {
  return useInfiniteQuery({
    queryKey: ['sessions', 'list', filters, limit],
    queryFn: ({ pageParam, signal }) => api.sessions({ ...filters, cursor: pageParam, limit }, signal),
    initialPageParam: '',
    getNextPageParam: (last: Page<Session>) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
  });
}

/** One page of sessions; used by Pulse, the palette and small widgets. */
export function useSessionsPage(filters: SessionFilters, limit: number, enabled = true) {
  return useQuery({
    queryKey: ['sessions', 'page', filters, limit],
    queryFn: ({ signal }) => api.sessions({ ...filters, limit }, signal),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export const useSession = (id: string) =>
  useQuery({ queryKey: ['session', id], queryFn: ({ signal }) => api.session(id, signal), enabled: id !== '' });

export const MESSAGE_PAGE = 200;

export function useMessages(id: string) {
  return useInfiniteQuery({
    queryKey: ['messages', id],
    queryFn: ({ pageParam, signal }) => api.messages(id, { after: pageParam, limit: MESSAGE_PAGE }, signal),
    initialPageParam: 0,
    // Always defined: after the last full page this is the tail cursor, so a
    // live session can be polled for new messages with fetchNextPage().
    getNextPageParam: (last: Page<Message>, all: Array<Page<Message>>) => {
      const n = Number(last.nextCursor);
      if (last.nextCursor !== '' && Number.isFinite(n)) return n;
      return all.reduce((max, p) => Math.max(max, p.items[p.items.length - 1]?.seq ?? 0), 0);
    },
    enabled: id !== '',
    staleTime: 10_000,
  });
}

/** Messages per page inside an expanded subagent card: small, because the list is not virtualised. */
export const NESTED_PAGE = 60;

/** A subagent's transcript, fetched only once its card is expanded. More pages load on request. */
export function useNestedMessages(id: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['messages', id, 'nested'],
    queryFn: ({ pageParam, signal }) => api.messages(id, { after: pageParam, limit: NESTED_PAGE }, signal),
    initialPageParam: 0,
    getNextPageParam: (last: Page<Message>) => {
      const n = Number(last.nextCursor);
      return last.nextCursor !== '' && Number.isFinite(n) ? n : undefined;
    },
    enabled: enabled && id !== '',
    staleTime: 10_000,
  });
}

/** True while older pages are still being walked (as opposed to tail polling). */
export function hasMoreHistory(data: InfiniteData<Page<Message>> | undefined): boolean {
  const last = data?.pages[data.pages.length - 1];
  return last !== undefined && last.nextCursor !== '';
}

export function flattenMessages(data: InfiniteData<Page<Message>> | undefined): Message[] {
  return data ? data.pages.flatMap((p) => p.items) : [];
}

export const useRaw = (vaultSeq: number | null) =>
  useQuery({
    queryKey: ['raw', vaultSeq],
    queryFn: ({ signal }) => api.raw(vaultSeq ?? 0, signal),
    enabled: vaultSeq !== null,
    staleTime: Infinity,
  });

export type SearchParams = { q: string; source?: string; project?: string; kind?: string; from?: number; to?: number; sort?: 'newest' };

export const useSearch = (p: SearchParams) =>
  useQuery({
    queryKey: ['search', p],
    queryFn: ({ signal }) => api.search({ ...p, limit: 50 }, signal),
    enabled: p.q.trim() !== '',
    placeholderData: keepPreviousData,
  });

export const useOverview = (f: RangeFilters) =>
  useQuery({
    queryKey: ['analytics', 'overview', f],
    queryFn: ({ signal }) => api.overview(f, signal),
    placeholderData: keepPreviousData,
  });

export type SeriesGroup = '' | 'source' | 'model' | 'project';

export const useTimeseries = (f: RangeFilters, group: SeriesGroup, bucket: 'day' | 'hour' = 'day') =>
  useQuery({
    queryKey: ['analytics', 'timeseries', f, group, bucket],
    queryFn: ({ signal }) => api.timeseries({ ...f, group, bucket, tz: TZ }, signal),
    placeholderData: keepPreviousData,
  });

export const useBreakdown = (dim: 'source' | 'model' | 'project', f: Pick<RangeFilters, 'from' | 'to'>, limit = 12) =>
  useQuery({
    queryKey: ['analytics', 'breakdown', dim, f.from, f.to, limit],
    queryFn: ({ signal }) => api.breakdown({ dim, from: f.from, to: f.to, limit }, signal),
    placeholderData: keepPreviousData,
  });

export const useTools = (f: Pick<RangeFilters, 'from' | 'to'>) =>
  useQuery({
    queryKey: ['analytics', 'tools', f.from, f.to],
    queryFn: ({ signal }) => api.tools({ from: f.from, to: f.to, limit: 30 }, signal),
    placeholderData: keepPreviousData,
  });

export const useHeatmap = (f: Pick<RangeFilters, 'from' | 'to'>) =>
  useQuery({
    queryKey: ['analytics', 'heatmap', f.from, f.to],
    queryFn: ({ signal }) => api.heatmap({ from: f.from, to: f.to, tz: TZ }, signal),
    placeholderData: keepPreviousData,
  });

export const useHours = (f: Pick<RangeFilters, 'from' | 'to'>) =>
  useQuery({
    queryKey: ['analytics', 'hours', f.from, f.to],
    queryFn: ({ signal }) => api.hours({ from: f.from, to: f.to, tz: TZ }, signal),
    placeholderData: keepPreviousData,
  });

/** Facts that are about money; left out when costs are hidden in Settings. */
export const COST_FACTS: ReadonlySet<string> = new Set(['priciest']);

export const useFacts = (showCost = true) =>
  useQuery({
    queryKey: ['facts'],
    queryFn: ({ signal }) => api.facts({ tz: TZ }, signal),
    staleTime: 60_000,
    select: showCost ? undefined : (facts: Fact[]) => facts.filter((f) => !COST_FACTS.has(f.id)),
  });

export const useProjects = () => useQuery({ queryKey: ['projects'], queryFn: ({ signal }) => api.projects(signal) });

export const useSources = () =>
  useQuery({ queryKey: ['sources'], queryFn: ({ signal }) => api.sources(signal), staleTime: 30_000 });

export const useModels = () =>
  useQuery({ queryKey: ['models'], queryFn: ({ signal }) => api.models(signal), staleTime: 60_000 });

export const useVaultStatus = () =>
  useQuery({ queryKey: ['vault', 'status'], queryFn: ({ signal }) => api.vaultStatus(signal) });

export const usePrices = () =>
  useQuery({ queryKey: ['settings', 'prices'], queryFn: ({ signal }) => api.prices(signal), staleTime: 60_000 });

/** Saves the price overrides, then refetches everything that shows a cost. */
export function useSavePrices() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (models: PriceEntry[]) => api.savePrices(models),
    onSuccess: (saved) => {
      qc.setQueryData(['settings', 'prices'], saved);
      return invalidateCosts(qc);
    },
  });
}

/** Which tools can be started. Fetched once at start-up too, so the New session dialog opens with the list ready. */
export const launchToolsQuery = {
  queryKey: ['launch', 'tools'] as const,
  queryFn: ({ signal }: { signal?: AbortSignal }) => api.launchTools(signal),
  staleTime: 30_000,
};

export const useLaunchTools = (enabled = true) => useQuery({ ...launchToolsQuery, enabled });

/** Starts a session. Never retried: a retry could start a second agent. */
export function useLaunch() {
  return useMutation({ mutationFn: (body: LaunchRequest) => api.launch(body), retry: false });
}

/** Runs Vigil remembers for a session (newest first, without their events). */
export const usePromptRuns = (sessionId: string, enabled: boolean) =>
  useQuery({ queryKey: ['prompt-runs', sessionId], queryFn: ({ signal }) => api.promptRuns(sessionId, signal), enabled, staleTime: 5_000 });

/** Every remembered run, for approval alerts on any screen. */
export const useAllPromptRuns = () => useQuery({ queryKey: ['prompt-runs', '*all'], queryFn: ({ signal }) => api.allPromptRuns(signal), staleTime: 5_000 });

/** One run with its events. */
export const usePromptRunDetail = (id: string | null) =>
  useQuery({ queryKey: ['prompt-run', id], queryFn: ({ signal }) => api.promptRun(id ?? '', signal), enabled: id !== null, staleTime: Infinity });

export function useSendPrompt(sessionId: string) {
  return useMutation({ mutationFn: (body: PromptRequest) => api.sendPrompt(sessionId, body), retry: false });
}

export function useAnswerPrompt() {
  return useMutation({
    mutationFn: (v: { runId: string; requestId: string; answer: PromptAnswer }) => api.answerPromptRun(v.runId, v.requestId, v.answer),
    retry: false,
  });
}

export function useCancelPrompt() {
  return useMutation({ mutationFn: (id: string) => api.cancelPromptRun(id), retry: false });
}

export const useMachine = () =>
  useQuery({ queryKey: ['settings', 'machine'], queryFn: ({ signal }) => api.machine(signal), staleTime: 60_000 });

/** Renames this computer, then refreshes the places that show the name. */
/** Turns the opt-in update check on or off, then refreshes health, which carries the result. */
export function useSaveUpdates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => api.saveUpdates(enabled),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['health'] }),
  });
}

export function useSaveMachine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.saveMachine(name),
    onSuccess: (saved) => {
      qc.setQueryData(['settings', 'machine'], saved);
      return qc.invalidateQueries({ queryKey: ['health'] });
    },
  });
}

export function useVerifyVault() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.verifyVault(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vault'] }),
  });
}

export function useSnapshotVault() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.snapshotVault(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vault'] }),
  });
}

export function useArchive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ids: string[]; archived: boolean }) =>
      Promise.all(v.ids.map((id) => api.setArchived(id, v.archived))),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['sessions'] }),
        qc.invalidateQueries({ queryKey: ['session'] }),
      ]),
  });
}

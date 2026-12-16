/**
 * Shared fixtures. Every test gets a network and console guard for free:
 * a test fails if the page logged an error, a request failed, the daemon
 * answered with an error status, or anything was requested from an origin
 * other than the private daemon on loopback.
 */
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';

export { expect };

export type Session = {
  id: string;
  title: string;
  cwd: string;
  model: string;
  message_count: number;
  cost_micros: number;
};

export type Part = { id: number; kind: string; text: string; tool_name?: string };
export type Message = {
  seq: number;
  id: string;
  role: string;
  vault_seq: number;
  parts: Part[];
  usage?: { in: number; out: number; cache_read: number; cache_write: number; cost_micros: number };
};

type Envelope<T> = { data: T | null; error: { code: string; message: string } | null; meta: { next_cursor: string } };

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set; run the suite with "pnpm e2e" so global setup starts the daemon`);
  return v;
}

/** Read-only access to the daemon, for expected values. Writes go through the UI, except cleanup. */
export class Api {
  constructor(private readonly ctx: APIRequestContext) {}

  async get<T>(path: string): Promise<T> {
    const res = await this.ctx.get(`/api/v1${path}`);
    const body = (await res.json()) as Envelope<T>;
    if (!res.ok() || body.data === null) throw new Error(`GET ${path}: ${res.status()} ${JSON.stringify(body.error)}`);
    return body.data;
  }

  sessions(query = ''): Promise<Session[]> {
    return this.get<Session[]>(`/sessions?limit=500${query}`);
  }

  async longestSession(): Promise<Session> {
    const all = await this.sessions();
    const longest = [...all].sort((a, b) => b.message_count - a.message_count)[0];
    if (!longest) throw new Error('the daemon has no sessions');
    return longest;
  }

  messages(id: string, limit = 200): Promise<Message[]> {
    return this.get<Message[]>(`/sessions/${encodeURIComponent(id)}/messages?limit=${limit}`);
  }

  async totalCostMicros(): Promise<number> {
    const o = await this.get<{ current: { cost_micros: number } }>('/analytics/overview');
    return o.current.cost_micros;
  }

  async clearPriceOverrides(): Promise<void> {
    const res = await this.ctx.put('/api/v1/settings/prices', { data: { models: [] }, headers: { 'X-Vigil-Request': '1' } });
    if (!res.ok()) throw new Error(`could not clear price overrides: ${res.status()}`);
  }
}

export type Guard = {
  consoleErrors: string[];
  failedRequests: string[];
  errorResponses: string[];
  /** Requests to anything but the daemon's own loopback origin. */
  foreignRequests: string[];
  /** Every request URL the browser made, for tests that assert on traffic. */
  requests: string[];
};

/** How Chromium, Firefox and WebKit report a request the page itself cancelled. */
const CANCELLED = ['net::ERR_ABORTED', 'NS_BINDING_ABORTED', 'NS_ERROR_ABORT', 'cancelled', 'Load request cancelled'];
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const LOCAL_SCHEMES = new Set(['data:', 'blob:', 'about:']);

export const sessionPath = (id: string): string => `/sessions/${encodeURIComponent(id)}`;

export const test = base.extend<{ guard: Guard; api: Api; theme: 'dark' | 'light' | null }>({
  // eslint-disable-next-line no-empty-pattern
  baseURL: async ({}, provide) => {
    await provide(env('VIGIL_E2E_URL'));
  },

  /** Set with test.use({ theme }) to force the stored theme preference before the app starts. */
  theme: [null, { option: true }],

  guard: [
    async ({ context, baseURL, theme }, provide) => {
      const origin = new URL(baseURL ?? '').origin;
      const guard: Guard = { consoleErrors: [], failedRequests: [], errorResponses: [], foreignRequests: [], requests: [] };

      if (theme) {
        await context.addInitScript((t) => {
          // axe opens a blank helper page in the same context; it has no storage.
          if (window.location.protocol === 'about:') return;
          const key = 'vigil.prefs.v1';
          const cur = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
          window.localStorage.setItem(key, JSON.stringify({ ...cur, theme: t }));
        }, theme);
      }

      context.on('console', (m) => {
        if (m.type() === 'error') guard.consoleErrors.push(m.text());
      });
      context.on('weberror', (e) => guard.consoleErrors.push(`uncaught: ${e.error().message}`));
      context.on('request', (r) => {
        const u = new URL(r.url());
        guard.requests.push(r.url());
        if (LOCAL_SCHEMES.has(u.protocol)) return;
        if (!LOOPBACK.has(u.hostname) || u.origin !== origin) guard.foreignRequests.push(r.url());
      });
      context.on('requestfailed', (r) => {
        const why = r.failure()?.errorText ?? 'unknown';
        // The browser cancelling its own request (the event stream on navigation, or a superseded query) is not a
        // failure. Each engine words it differently.
        if (!CANCELLED.some((c) => why.includes(c))) guard.failedRequests.push(`${r.method()} ${r.url()}: ${why}`);
      });
      context.on('response', (r) => {
        if (r.status() >= 400) guard.errorResponses.push(`${r.status()} ${r.request().method()} ${r.url()}`);
      });

      await provide(guard);

      expect.soft(guard.foreignRequests, 'requests to an origin other than the loopback daemon').toEqual([]);
      expect.soft(guard.consoleErrors, 'console errors').toEqual([]);
      expect.soft(guard.failedRequests, 'failed requests').toEqual([]);
      expect.soft(guard.errorResponses, 'HTTP error responses').toEqual([]);
    },
    { auto: true },
  ],

  api: async ({ playwright, baseURL }, provide) => {
    const ctx = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { Authorization: `Bearer ${env('VIGIL_E2E_TOKEN')}` },
    });
    await provide(new Api(ctx));
    await ctx.dispose();
  },
});

/** Wait until no loading placeholder is left on the page. */
export async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('status', { name: /^Loading/ })).toHaveCount(0);
}

/** Dollars as the UI prints whole-cent amounts. */
export const dollars = (micros: number): string => `$${(micros / 1_000_000).toFixed(2)}`;

/** The scrollable element that holds `inner` (or `inner` itself). */
export async function scrollerOf(page: Page, innerSelector: string): Promise<void> {
  await page.evaluate((sel) => {
    let el = document.querySelector<HTMLElement>(sel);
    while (el) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) break;
      el = el.parentElement;
    }
    if (!el) throw new Error(`no scrollable ancestor for ${sel}`);
    document.querySelectorAll('[data-e2e-scroller]').forEach((x) => x.removeAttribute('data-e2e-scroller'));
    el.setAttribute('data-e2e-scroller', '');
  }, innerSelector);
}

type AxeResults = Awaited<ReturnType<AxeBuilder['analyze']>>;

const IDREF_ATTRS = ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-details', 'aria-errormessage', 'aria-flowto', 'aria-activedescendant'];

/**
 * Run axe for WCAG 2.1 A and AA on the whole page, every rule enabled.
 *
 * Firefox only: Playwright's role locators read `element.ariaLabelledByElements` from their isolated world, and
 * the Firefox build Playwright ships (1572) then segfaults the tab when axe reads the same property from the page's
 * world (seen on Pulse, whose "Live now" section is named by its heading). Writing each id-reference attribute back
 * with its own value drops the engine's cached list and changes nothing in the document.
 */
export async function axeScan(page: Page): Promise<AxeResults> {
  if (page.context().browser()?.browserType().name() === 'firefox') {
    await page.evaluate((attrs) => {
      for (const attr of attrs) {
        for (const el of document.querySelectorAll(`[${attr}]`)) el.setAttribute(attr, el.getAttribute(attr) ?? '');
      }
    }, IDREF_ATTRS);
  }
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
}

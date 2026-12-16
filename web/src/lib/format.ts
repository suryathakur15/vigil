/** Pure display formatters. No locale-dependent output, so tests are stable. */

const UNITS = [
  { v: 1e12, s: 'T' },
  { v: 1e9, s: 'B' },
  { v: 1e6, s: 'M' },
  { v: 1e3, s: 'K' },
] as const;

function trimZero(s: string): string {
  return s.includes('.') ? s.replace(/\.0+$/, '') : s;
}

/** 950 → "950", 1234 → "1.2K", 3_400_000 → "3.4M". */
export function compact(n: number): string {
  if (!Number.isFinite(n)) return '–';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs < 1000) return `${sign}${Math.round(abs)}`;
  for (let i = 0; i < UNITS.length; i++) {
    const u = UNITS[i];
    if (!u || abs < u.v) continue;
    const scaled = abs / u.v;
    const text = scaled >= 100 ? String(Math.round(scaled)) : trimZero(scaled.toFixed(1));
    // 999_950 rounds to "1000K"; promote it to the next unit instead.
    const bigger = UNITS[i - 1];
    if (text === '1000' && bigger) return `${sign}1${bigger.s}`;
    return `${sign}${text}${u.s}`;
  }
  return `${sign}${Math.round(abs)}`;
}

/** Exact integer with thin thousands separators: 1234567 → "1,234,567". */
export function exact(n: number): string {
  if (!Number.isFinite(n)) return '–';
  const sign = n < 0 ? '-' : '';
  return sign + String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function tokens(n: number): string {
  return compact(n);
}

/** Cost from millionths of a dollar: 1_230_000 → "$1.23", 4_000 → "<$0.01", 0 → "$0.00". */
export function cost(micros: number): string {
  if (!Number.isFinite(micros)) return '–';
  if (micros <= 0) return '$0.00';
  const dollars = micros / 1e6;
  if (dollars < 0.01) return '<$0.01';
  if (dollars >= 10_000) return `$${compact(dollars)}`;
  if (dollars >= 1000) return `$${exact(dollars)}`;
  return `$${dollars.toFixed(2)}`;
}

/** Like `cost`, with more digits below one cent: single messages usually cost a fraction of a cent. */
export function costFine(micros: number): string {
  if (!Number.isFinite(micros)) return '–';
  if (micros <= 0 || micros >= 10_000) return cost(micros);
  if (micros < 100) return '<$0.0001';
  return `$${(micros / 1e6).toFixed(4)}`;
}

/**
 * Cost for something with a known token count. Zero cost with tokens spent
 * means the model has no price, which is not the same as free.
 */
export function costOrNoPrice(micros: number, tokenCount: number): string {
  return micros <= 0 && tokenCount > 0 ? 'no price' : cost(micros);
}

/** Duration in ms: "850ms", "42s", "3m 05s", "2h 14m", "3d 4h". */
export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '–';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

/** "just now", "5m ago", "3h ago", "yesterday", "4d ago", "3w ago", "5mo ago", "2y ago". */
export function relativeTime(ts: number, now: number = Date.now()): string {
  if (!ts) return '–';
  const diff = now - ts;
  if (diff < 0) return 'just now';
  const s = Math.floor(diff / 1000);
  if (s < 45) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 1) return '1m ago';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d}d ago`;
  if (d < 30) return `${Math.floor(d / 7)}w ago`;
  if (d < 365) return `${Math.floor(d / 30)}mo ago`;
  return `${Math.floor(d / 365)}y ago`;
}

/** Bytes, base 1024: "512 B", "1.5 KB", "3.2 MB". */
export function bytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '–';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : trimZero(v.toFixed(1))} ${units[i] ?? 'TB'}`;
}

/** Last path segment: "/Users/dev/code/orbit-api/" → "orbit-api". Handles Windows separators. */
export function projectName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  if (trimmed === '') return path === '' ? 'No project' : '/';
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

/** Shorten a home-relative path for display: "/Users/dev/code/x" → "~/code/x", "C:\\Users\\dev\\x" → "~\\x". */
export function shortPath(path: string): string {
  return path.replace(/^\/(?:Users|home)\/[^/]+/, '~').replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~');
}

export function percent(ratio: number, digits = 0): string {
  if (!Number.isFinite(ratio)) return '–';
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** Signed change between two values as a ratio, or null when there is no baseline. */
export function delta(current: number, previous: number): number | null {
  if (!previous) return null;
  return (current - previous) / previous;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const pad = (n: number): string => String(n).padStart(2, '0');

/** "14:05" in local time. */
export function clock(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "12 Dec" or "12 Dec 2025" when the year differs from `now`. */
export function dayLabel(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()] ?? ''}`;
  return d.getFullYear() === new Date(now).getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

export function dateTime(ts: number, now: number = Date.now()): string {
  if (!ts) return '–';
  return `${dayLabel(ts, now)}, ${clock(ts)}`;
}

/** Local calendar key "YYYY-MM-DD". */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Heading for a day group: "Today", "Yesterday" or "Mon 8 Dec". */
export function dayHeading(ts: number, now: number = Date.now()): string {
  const key = dayKey(ts);
  if (key === dayKey(now)) return 'Today';
  if (key === dayKey(now - 86_400_000)) return 'Yesterday';
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ts).getDay()] ?? '';
  return `${wd} ${dayLabel(ts, now)}`;
}

/** Friendly model label: strips date suffixes such as "-20251001". */
export function modelLabel(model: string): string {
  if (!model) return 'unknown model';
  return model.replace(/-\d{8}$/, '');
}

/** "v0.1.3" for "0.1.3" or "v0.1.3": the daemon reports git tags, which already start with "v". */
export function versionLabel(version: string): string {
  return version.startsWith('v') ? version : `v${version}`;
}

/** "1 session", "2 sessions", "1,204 messages". `many` defaults to `one` + "s"; `fmt` formats the number. */
export function counted(n: number, one: string, many = `${one}s`, fmt: (n: number) => string = exact): string {
  return `${fmt(n)} ${n === 1 ? one : many}`;
}

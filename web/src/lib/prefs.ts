/**
 * Typed preference storage. localStorage can throw (private mode, quota,
 * disabled storage), so every access is guarded and falls back to defaults.
 */
import { isRecord } from './decode';

export type Theme = 'dark' | 'light' | 'system';
export type Density = 'comfortable' | 'compact';
export type GroupBy = 'day' | 'project' | 'none';
/** Session page header: collapsed by default with a button to expand; auto shrinks it while reading. */
export type HeaderMode = 'auto' | 'expanded' | 'compact';
export type PromptModePref = 'plan' | 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions';
/** The page background: drifting colour fields, a still accent gradient, or flat. */
export type Backdrop = 'aurora' | 'gradient' | 'plain';
/** How primary buttons are filled. */
export type ButtonStyle = 'solid' | 'gradient' | 'soft' | 'outline';
export type Corners = 'rounded' | 'soft' | 'sharp';
export type TextSize = 'small' | 'default' | 'large';

export const BACKDROPS = ['aurora', 'gradient', 'plain'] as const;
export const BUTTON_STYLES = ['solid', 'gradient', 'soft', 'outline'] as const;
export const CORNERS = ['rounded', 'soft', 'sharp'] as const;
export const TEXT_SIZES = ['small', 'default', 'large'] as const;

export const ACCENTS = [
  { id: 'indigo', label: 'Indigo', hue: 275 },
  { id: 'violet', label: 'Violet', hue: 305 },
  { id: 'rose', label: 'Rose', hue: 10 },
  { id: 'amber', label: 'Amber', hue: 70 },
  { id: 'green', label: 'Green', hue: 155 },
  { id: 'teal', label: 'Teal', hue: 195 },
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];

export type SavedSessionFilters = {
  source: string;
  client: string;
  model: string;
  project: string;
  errors: boolean;
  subagents: boolean;
  rangeDays: number;
  groupBy: GroupBy;
};

export const RAIL_MIN = 180;
export const RAIL_MAX = 360;
export const RAIL_DEFAULT = 220;

export function clampRailWidth(w: number): number {
  return Number.isFinite(w) ? Math.round(Math.min(RAIL_MAX, Math.max(RAIL_MIN, w))) : RAIL_DEFAULT;
}

export type Prefs = {
  theme: Theme;
  accent: AccentId;
  density: Density;
  railCollapsed: boolean;
  /** Width of the expanded navigation rail in px. */
  railWidth: number;
  reduceMotion: boolean;
  /** New session dialog: open a Terminal window attached to the session. */
  launchOpenTerminal: boolean;
  /** New session dialog: the tool chosen last time. */
  launchTool: string;
  sessionFilters: SavedSessionFilters;
  analyticsRangeDays: number;
  sessionHeader: HeaderMode;
  /** Composer choices, kept between sessions. Empty model or effort means the session's own. */
  promptMode: PromptModePref;
  promptModel: string;
  promptEffort: string;
  /** Off hides every cost and spend view (columns, tiles, charts, per-message prices); nothing is shown as $0. */
  showCost: boolean;
  backdrop: Backdrop;
  buttonStyle: ButtonStyle;
  corners: Corners;
  textSize: TextSize;
  /** A desktop notification when a run needs approval and Vigil is in the background (needs the browser's permission). */
  approvalNotify: boolean;
  /** A short chime when a run needs approval. */
  approvalSound: boolean;
};

export const DEFAULT_PREFS: Prefs = {
  theme: 'dark',
  accent: 'indigo',
  density: 'comfortable',
  railCollapsed: false,
  railWidth: 220,
  reduceMotion: false,
  launchOpenTerminal: true,
  launchTool: '',
  sessionFilters: {
    source: '',
    client: '',
    model: '',
    project: '',
    errors: false,
    subagents: false,
    rangeDays: 0,
    groupBy: 'day',
  },
  analyticsRangeDays: 30,
  sessionHeader: 'compact',
  promptMode: 'plan',
  promptModel: '',
  promptEffort: '',
  showCost: true,
  backdrop: 'aurora',
  buttonStyle: 'solid',
  corners: 'rounded',
  textSize: 'default',
  approvalNotify: false,
  approvalSound: false,
};

const KEY = 'vigil.prefs.v1';

function pick<V extends string>(v: unknown, allowed: readonly V[], fallback: V): V {
  return allowed.find((a) => a === v) ?? fallback;
}

const text = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);
const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const count = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;

/** Narrow arbitrary stored JSON into a complete, valid Prefs object. */
export function sanitizePrefs(raw: unknown): Prefs {
  if (!isRecord(raw)) return DEFAULT_PREFS;
  const d = DEFAULT_PREFS;
  const f = isRecord(raw.sessionFilters) ? raw.sessionFilters : {};
  return {
    theme: pick(raw.theme, ['dark', 'light', 'system'] as const, d.theme),
    accent: pick(
      raw.accent,
      ACCENTS.map((a) => a.id),
      d.accent,
    ),
    density: pick(raw.density, ['comfortable', 'compact'] as const, d.density),
    railCollapsed: flag(raw.railCollapsed, d.railCollapsed),
    railWidth: clampRailWidth(typeof raw.railWidth === 'number' ? raw.railWidth : d.railWidth),
    reduceMotion: flag(raw.reduceMotion, d.reduceMotion),
    approvalNotify: flag(raw.approvalNotify, d.approvalNotify),
    approvalSound: flag(raw.approvalSound, d.approvalSound),
    launchOpenTerminal: flag(raw.launchOpenTerminal, d.launchOpenTerminal),
    launchTool: text(raw.launchTool, d.launchTool),
    sessionFilters: {
      source: text(f.source, ''),
      client: text(f.client, ''),
      model: text(f.model, ''),
      project: text(f.project, ''),
      errors: flag(f.errors, false),
      subagents: flag(f.subagents, false),
      rangeDays: count(f.rangeDays, 0),
      groupBy: pick(f.groupBy, ['day', 'project', 'none'] as const, 'day'),
    },
    analyticsRangeDays: count(raw.analyticsRangeDays, d.analyticsRangeDays),
    sessionHeader: pick(raw.sessionHeader, ['auto', 'expanded', 'compact'] as const, d.sessionHeader),
    // Full access (bypassPermissions) is never restored: after a reload the composer is back to a mode with checks.
    promptMode: pick(raw.promptMode, ['plan', 'default', 'acceptEdits', 'auto'] as const, d.promptMode),
    promptModel: text(raw.promptModel, d.promptModel),
    promptEffort: text(raw.promptEffort, d.promptEffort),
    showCost: flag(raw.showCost, d.showCost),
    backdrop: pick(raw.backdrop, BACKDROPS, d.backdrop),
    buttonStyle: pick(raw.buttonStyle, BUTTON_STYLES, d.buttonStyle),
    corners: pick(raw.corners, CORNERS, d.corners),
    textSize: pick(raw.textSize, TEXT_SIZES, d.textSize),
  };
}

export function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? sanitizePrefs(JSON.parse(raw) as unknown) : DEFAULT_PREFS;
  } catch (err) {
    console.warn('vigil: could not read preferences, using defaults', err);
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: Prefs): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
    return true;
  } catch (err) {
    console.warn('vigil: could not save preferences', err);
    return false;
  }
}

export function accentHue(id: AccentId): number {
  return ACCENTS.find((a) => a.id === id)?.hue ?? 275;
}

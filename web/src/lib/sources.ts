/**
 * Fixed identity per agent tool (source): one hue, one icon, one label.
 * Colour is never the only signal; the icon and label always accompany it.
 */
import { Bot, Gem, Glasses, MessageSquare, Monitor, MousePointer2, Sparkles, SquareTerminal, type LucideIcon } from 'lucide-react';

export type SourceIdentity = {
  id: string;
  label: string;
  provider: string;
  /** CSS colour, defined as a token in tokens.css. */
  color: string;
  icon: LucideIcon;
};

const KNOWN: Record<string, SourceIdentity> = {
  claudecode: { id: 'claudecode', label: 'Claude Code', provider: 'Anthropic', color: 'var(--src-anthropic)', icon: Sparkles },
  codex: { id: 'codex', label: 'Codex', provider: 'OpenAI', color: 'var(--src-openai)', icon: SquareTerminal },
  cursor: { id: 'cursor', label: 'Cursor', provider: 'Cursor', color: 'var(--src-cursor)', icon: MousePointer2 },
  copilot: { id: 'copilot', label: 'Copilot', provider: 'GitHub', color: 'var(--src-copilot)', icon: Glasses },
  gemini: { id: 'gemini', label: 'Gemini', provider: 'Google', color: 'var(--src-google)', icon: Gem },
  claudedesktop: { id: 'claudedesktop', label: 'Claude Desktop', provider: 'Anthropic', color: 'var(--src-anthropic)', icon: Monitor },
  claudeai: { id: 'claudeai', label: 'Claude.ai', provider: 'Anthropic', color: 'var(--src-anthropic)', icon: MessageSquare },
  chatgpt: { id: 'chatgpt', label: 'ChatGPT', provider: 'OpenAI', color: 'var(--src-openai)', icon: MessageSquare },
};

function titleCase(id: string): string {
  return id
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function sourceIdentity(id: string): SourceIdentity {
  const known = KNOWN[id];
  if (known) return known;
  return { id, label: titleCase(id) || 'Unknown', provider: '', color: 'var(--src-generic)', icon: Bot };
}

export const KNOWN_SOURCE_IDS: readonly string[] = Object.keys(KNOWN);

/** Stable series colour for a model or other free-form key (chart palettes). */
export const SERIES_COLORS = [
  'var(--series-1)',
  'var(--series-2)',
  'var(--series-3)',
  'var(--series-4)',
  'var(--series-5)',
  'var(--series-6)',
  'var(--series-7)',
] as const;

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length] ?? 'var(--series-1)';
}

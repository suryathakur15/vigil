/** Form logic for the New session dialog. Pure, so it is tested without a browser. */
import type { LaunchRequest, LaunchTool, Project } from '../lib/types';

export const PROMPT_MAX_BYTES = 16 * 1024;

export type LaunchForm = { tool: string; cwd: string; prompt: string; openTerminal: boolean };

export type LaunchErrors = { tool?: string; cwd?: string; prompt?: string };

/** An absolute path on macOS, Linux or Windows. Whether the folder exists is the daemon's call. */
export function isAbsolutePath(path: string): boolean {
  return /^(\/|~\/|[A-Za-z]:[\\/])/.test(path.trim()) && !/[\r\n]/.test(path);
}

/** The tool to preselect: the one used last time if it can still be started, else the first available one. */
export function defaultTool(tools: ReadonlyArray<LaunchTool>, last: string): string {
  const usable = tools.filter((t) => t.available);
  return (usable.find((t) => t.id === last) ?? usable[0])?.id ?? '';
}

/** Known project folders, most recently used first, without the "no folder" entry. */
export function folderOptions(projects: ReadonlyArray<Project>): string[] {
  return [...projects].filter((p) => p.path !== '').sort((a, b) => b.last_at - a.last_at).map((p) => p.path);
}

export function validateLaunch(form: LaunchForm, tools: ReadonlyArray<LaunchTool>): LaunchErrors {
  const errors: LaunchErrors = {};
  const tool = tools.find((t) => t.id === form.tool);
  if (!tool) errors.tool = 'Choose a tool.';
  else if (!tool.available) errors.tool = `${tool.name} is not installed on this machine.`;
  const cwd = form.cwd.trim();
  if (cwd === '') errors.cwd = 'Choose or type a folder.';
  else if (!isAbsolutePath(cwd)) errors.cwd = 'Use an absolute path, for example /Users/you/code/project.';
  if (tool?.prompt && new TextEncoder().encode(form.prompt).length > PROMPT_MAX_BYTES) errors.prompt = 'The first prompt can be at most 16 KB.';
  return errors;
}

export function hasErrors(e: LaunchErrors): boolean {
  return Object.values(e).some((m) => m !== undefined);
}

/** The request body. The prompt is sent only when the tool takes one and it is not blank. */
export function launchBody(form: LaunchForm, tools: ReadonlyArray<LaunchTool>): LaunchRequest {
  const tool = tools.find((t) => t.id === form.tool);
  const prompt = tool?.prompt && form.prompt.trim() !== '' ? form.prompt : undefined;
  return { tool: form.tool, cwd: form.cwd.trim(), ...(prompt !== undefined ? { prompt } : {}), open_terminal: form.openTerminal };
}

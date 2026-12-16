import { CircleCheck, Play, TriangleAlert } from 'lucide-react';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { usePrefs } from '../app/prefs';
import { errorMessage } from '../lib/api';
import { shortPath } from '../lib/format';
import { useLaunch, useLaunchTools, useProjects } from '../lib/queries';
import { sourceIdentity } from '../lib/sources';
import type { LaunchResult, LaunchTool } from '../lib/types';
import { CopyButton } from '../ui/CodeBlock';
import { Button } from '../ui/controls';
import { QueryBoundary, Skeleton } from '../ui/feedback';
import { Dialog } from '../ui/overlays';
import { FolderCombobox } from './FolderCombobox';
import { defaultTool, folderOptions, hasErrors, launchBody, validateLaunch, type LaunchForm } from './launchForm';
import s from './launch.module.css';

type FormProps = { tools: LaunchTool[]; presetCwd: string; onClose: () => void };

function Started({ result, tool, cwd, onClose, onAgain }: { result: LaunchResult; tool: string; cwd: string; onClose: () => void; onAgain: () => void }) {
  return (
    <div className={s.done} role="status">
      <p className={s.doneTitle}>
        <CircleCheck size={18} aria-hidden /> {tool} started in <span className="mono">{shortPath(cwd)}</span>
      </p>
      <dl className={s.doneList}>
        <div>
          <dt>tmux session</dt>
          <dd className="mono">{result.tmux_session}</dd>
        </div>
        <div>
          <dt>Attach with</dt>
          <dd className={s.attach}>
            <code className="mono">{result.attach_command}</code>
            <CopyButton text={result.attach_command} label="Copy the attach command" />
          </dd>
        </div>
        <div>
          <dt>Terminal</dt>
          <dd>{result.terminal_opened ? 'A Terminal window was opened on the session.' : result.terminal_error ? `No window was opened: ${result.terminal_error}` : 'No window was opened. Use the attach command.'}</dd>
        </div>
      </dl>
      <p className={s.note}>The session appears under Live on the home page once the tool writes its first record, usually within a few seconds.</p>
      <div className={s.actions}>
        <Button variant="ghost" onClick={onAgain}>
          Start another
        </Button>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

function Form({ tools, presetCwd, onClose }: FormProps) {
  const { prefs, update } = usePrefs();
  const projects = useProjects();
  const launch = useLaunch();
  const ids = useId();
  const folders = useMemo(() => folderOptions(projects.data ?? []), [projects.data]);
  const [form, setForm] = useState<LaunchForm>(() => ({ tool: defaultTool(tools, prefs.launchTool), cwd: presetCwd, prompt: '', openTerminal: prefs.launchOpenTerminal }));
  const [attempted, setAttempted] = useState(false);
  const tool = tools.find((t) => t.id === form.tool);
  const errors = validateLaunch(form, tools);
  const shown = attempted ? errors : {};
  const set = (patch: Partial<LaunchForm>): void => {
    setForm((f) => ({ ...f, ...patch }));
    if (launch.isError) launch.reset();
  };

  // Nothing is ever started without this explicit action: a click on Start, or Cmd/Ctrl+Enter in the form.
  const submit = (): void => {
    setAttempted(true);
    if (hasErrors(errors) || launch.isPending) return;
    update({ launchTool: form.tool, launchOpenTerminal: form.openTerminal });
    launch.mutate(launchBody(form, tools));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };

  if (launch.data) {
    return <Started result={launch.data} tool={tool?.name ?? form.tool} cwd={form.cwd.trim()} onClose={onClose} onAgain={() => launch.reset()} />;
  }

  const none = tools.every((t) => !t.available);
  return (
    <form
      className={s.form}
      noValidate
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset className={s.field}>
        <legend className={s.label}>Tool</legend>
        <div className={s.tools} role="radiogroup" aria-label="Tool" aria-invalid={shown.tool !== undefined || undefined}>
          {tools.map((t) => {
            const Icon = sourceIdentity(t.id).icon;
            return (
              <button key={t.id} type="button" role="radio" aria-checked={form.tool === t.id} disabled={!t.available} className={s.tool} onClick={() => set({ tool: t.id })}>
                <Icon size={15} aria-hidden />
                <span>{t.name}</span>
                {!t.available && <span className={s.toolNote}>not installed</span>}
              </button>
            );
          })}
        </div>
        {none && <p className={s.hint}>None of the tools Vigil can start is installed here, or tmux is missing. Vigil starts sessions inside tmux, so this works on macOS and Linux.</p>}
        {shown.tool && <p className={s.error}>{shown.tool}</p>}
      </fieldset>

      <div className={s.field}>
        <label className={s.label} htmlFor={`${ids}-cwd`}>
          Folder
        </label>
        <FolderCombobox id={`${ids}-cwd`} value={form.cwd} onChange={(cwd) => set({ cwd })} folders={folders} invalid={shown.cwd !== undefined} describedBy={`${ids}-cwd-hint`} />
        <p id={`${ids}-cwd-hint`} className={s.hint}>
          Pick a known project or type any absolute path. The agent starts in this folder.
        </p>
        {shown.cwd && <p className={s.error}>{shown.cwd}</p>}
      </div>

      <div className={s.field}>
        <label className={s.label} htmlFor={`${ids}-prompt`}>
          First prompt <span className={s.optional}>optional</span>
        </label>
        <textarea
          id={`${ids}-prompt`}
          className={s.textarea}
          rows={4}
          value={tool && !tool.prompt ? '' : form.prompt}
          onChange={(e) => set({ prompt: e.target.value })}
          disabled={tool !== undefined && !tool.prompt}
          aria-invalid={shown.prompt !== undefined || undefined}
          aria-describedby={`${ids}-prompt-hint`}
          placeholder={tool && !tool.prompt ? '' : 'What should the agent do first?'}
        />
        <p id={`${ids}-prompt-hint`} className={s.hint}>
          {tool && !tool.prompt ? `${tool.name} cannot be given a first prompt when it starts. Type it in the tool once it is open.` : 'Passed to the tool as its first message. Leave empty to start with a blank session.'}
        </p>
        {shown.prompt && <p className={s.error}>{shown.prompt}</p>}
      </div>

      <label className={s.check}>
        <input type="checkbox" checked={form.openTerminal} onChange={(e) => set({ openTerminal: e.target.checked })} />
        <span>Open a Terminal window</span>
      </label>

      <p className={s.summary} aria-live="polite">
        {tool && form.cwd.trim() !== '' ? (
          <>
            This will start <strong>{tool.name}</strong> on this computer in <span className="mono">{form.cwd.trim()}</span>, in a new tmux session.
          </>
        ) : (
          'Choose a tool and a folder. Nothing starts until you press Start session.'
        )}
      </p>

      <div role="alert">
        {launch.isError && (
          <p className={s.failed}>
            <TriangleAlert size={15} aria-hidden /> Could not start the session: {errorMessage(launch.error)}
          </p>
        )}
      </div>

      <div className={s.actions}>
        <span className={s.keys}>⌘ or Ctrl + Enter starts it</span>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" icon={<Play />} loading={launch.isPending}>
          Start session
        </Button>
      </div>
    </form>
  );
}

type Props = { open: boolean; onOpenChange: (open: boolean) => void; /** Folder to preselect, when opened from a project or a session. */ presetCwd: string };

/** Starts an agent tool on this machine. The user always sees the tool and the folder before confirming. */
export function NewSessionDialog({ open, onOpenChange, presetCwd }: Props) {
  const tools = useLaunchTools(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New session" description="Start an agent tool in a folder on this computer." width={560} solid>
      <div className={s.body}>
        <QueryBoundary query={tools} skeleton={
            <div className={s.loading} role="status">
              <Skeleton height={36} radius={10} />
              <p className={s.loadingText}>Checking which tools are installed on this computer…</p>
              <Skeleton height={180} radius={10} />
            </div>
          } errorTitle="Could not load the tools Vigil can start" compactError>
          {(list) => <Form tools={list} presetCwd={presetCwd} onClose={() => onOpenChange(false)} />}
        </QueryBoundary>
      </div>
    </Dialog>
  );
}

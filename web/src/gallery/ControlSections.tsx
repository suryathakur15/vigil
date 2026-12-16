import { Archive, Filter, Play, Search, Settings, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Chip, IconButton, Kbd, Segmented, TabPanel, Tabs, TextInput, Toggle } from '../ui/controls';
import { Dialog, Popover, Select, Sheet, Tooltip } from '../ui/overlays';
import { SourceBadge } from '../ui/surfaces';
import { Section, Specimen } from './Section';
import s from './gallery.module.css';

export function Buttons() {
  const [loading, setLoading] = useState(false);
  const run = (): void => {
    setLoading(true);
    window.setTimeout(() => setLoading(false), 1200);
  };
  return (
    <Section id="buttons" title="Button and IconButton" note="One primary action per view. Icon buttons always carry a label, shown as a tooltip.">
      <Specimen label="Variants">
        <Button variant="primary" icon={<Play />}>Primary</Button>
        <Button>Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger" icon={<Trash2 />}>Danger</Button>
      </Specimen>
      <Specimen label="States">
        <Button size="sm">Small</Button>
        <Button disabled>Disabled</Button>
        <Button variant="primary" loading={loading} onClick={run}>
          {loading ? 'Working' : 'Click to load'}
        </Button>
      </Specimen>
      <Specimen label="Icon buttons">
        <IconButton label="Filter"><Filter /></IconButton>
        <IconButton label="Archive" shortcut="E"><Archive /></IconButton>
        <IconButton label="Starred" active><Star /></IconButton>
        <IconButton label="Settings" disabled><Settings /></IconButton>
      </Specimen>
    </Section>
  );
}

export function ChipsAndBadges() {
  const [errors, setErrors] = useState(true);
  const [project, setProject] = useState(true);
  return (
    <Section id="chips" title="Chip, Badge and Kbd" note="Chips filter. Badges state a fact. Neither is the only carrier of meaning.">
      <Specimen label="Chips">
        <Chip selected={errors} onClick={() => setErrors(!errors)}>Has errors</Chip>
        <Chip icon={<SourceBadge source="codex" showLabel={false} size="sm" />}>Codex</Chip>
        {project ? (
          <Chip selected onRemove={() => setProject(false)}>project: orbit-api</Chip>
        ) : (
          <Chip onClick={() => setProject(true)}>Restore removed chip</Chip>
        )}
      </Specimen>
      <Specimen label="Badges">
        <Badge>neutral</Badge>
        <Badge tone="accent">accent</Badge>
        <Badge tone="ok">ok</Badge>
        <Badge tone="warn">warn</Badge>
        <Badge tone="err">3 errors</Badge>
        <Badge mono>claude-sonnet-4-5</Badge>
      </Specimen>
      <Specimen label="Keys">
        <Kbd>⌘</Kbd>
        <Kbd>K</Kbd>
        <Kbd>g</Kbd>
        <Kbd>s</Kbd>
        <Kbd>Esc</Kbd>
      </Specimen>
    </Section>
  );
}

export function Inputs() {
  const [range, setRange] = useState<'7' | '30' | '90'>('30');
  const [on, setOn] = useState(true);
  const [text, setText] = useState('');
  const [model, setModel] = useState('');
  const [tab, setTab] = useState('input');
  return (
    <Section id="inputs" title="Segmented, Toggle, TextInput, Select and Tabs">
      <Specimen label="Segmented">
        <Segmented
          label="Range"
          value={range}
          onChange={setRange}
          options={[
            { value: '7', label: '7 days' },
            { value: '30', label: '30 days' },
            { value: '90', label: '90 days' },
          ]}
        />
        <Segmented
          size="sm"
          label="Range, small"
          value={range}
          onChange={setRange}
          options={[
            { value: '7', label: '7d' },
            { value: '30', label: '30d' },
            { value: '90', label: '90d' },
          ]}
        />
      </Specimen>
      <Specimen label="Toggle">
        <Toggle label="Include subagents" checked={on} onChange={setOn} />
        <Toggle label="Disabled" checked={false} onChange={() => undefined} disabled />
      </Specimen>
      <Specimen label="TextInput">
        <TextInput value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter by title…" aria-label="Filter by title" icon={<Search />} trailing={<Kbd>/</Kbd>} />
      </Specimen>
      <Specimen label="Select">
        <Select
          label="Model"
          allLabel="All models"
          value={model}
          onChange={setModel}
          options={[
            { value: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5' },
            { value: 'gpt-5-codex', label: 'gpt-5-codex' },
            { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
          ]}
        />
      </Specimen>
      <Specimen label="Tabs" column>
        <Tabs
          label="Tool call details"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'input', label: 'Input' },
            { value: 'output', label: 'Output' },
            { value: 'raw', label: 'Raw record' },
          ]}
        >
          <TabPanel value="input" className={s.tabBody}>The arguments the agent passed to the tool.</TabPanel>
          <TabPanel value="output" className={s.tabBody}>What the tool returned.</TabPanel>
          <TabPanel value="raw" className={s.tabBody}>The record exactly as it was written to disk.</TabPanel>
        </Tabs>
      </Specimen>
    </Section>
  );
}

export function Overlays() {
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState(false);
  return (
    <Section id="overlays" title="Tooltip, Popover, Dialog and Sheet" note="Floating panels are glass. They trap focus and close on Escape.">
      <Specimen label="Open one">
        <Tooltip content="Tooltips name the control" shortcut="T">
          <Button variant="ghost">Hover or focus me</Button>
        </Tooltip>
        <Popover label="Example popover" trigger={<Button>Popover</Button>}>
          <div className={s.popBody}>
            <strong>Glass popover</strong>
            <p>Anchored to its trigger. Content behind it stays readable through the scrim.</p>
          </div>
        </Popover>
        <Button onClick={() => setDialog(true)}>Dialog</Button>
        <Button onClick={() => setSheet(true)}>Sheet</Button>
      </Specimen>
      <Dialog open={dialog} onOpenChange={setDialog} title="Archive 3 sessions?" description="Archiving only hides a session. Nothing is deleted from the vault.">
        <div className={s.dialogBody}>
          <Button variant="ghost" onClick={() => setDialog(false)}>Cancel</Button>
          <Button variant="primary" icon={<Archive />} onClick={() => setDialog(false)}>Archive</Button>
        </div>
      </Dialog>
      <Sheet open={sheet} onOpenChange={setSheet} title="Inspector">
        <p className={s.sheetText}>Below 900 px the inspector becomes this sheet.</p>
      </Sheet>
    </Section>
  );
}

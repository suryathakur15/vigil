import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../lib/types';
import { describeActivity } from './activity';

const msg = (role: Message['role'], parts: Array<Partial<Part> & Pick<Part, 'kind'>>): Message => ({
  seq: 1, id: 'm', role, model: '', ts: 0, vault_seq: 1,
  parts: parts.map((p, i) => ({ id: i, text: '', bytes: 0, ...p })),
});

describe('describeActivity', () => {
  it('describes the most recent part', () => {
    expect(describeActivity([msg('assistant', [{ kind: 'tool_call', tool_name: 'Edit', tool_input: '{"file_path":"/a/b/store.go"}' }])])).toEqual({
      label: 'editing', detail: 'store.go', tone: 'working',
    });
    expect(describeActivity([msg('assistant', [{ kind: 'tool_call', tool_name: 'Bash', tool_input: '{"command":"go test ./..."}' }])])?.detail).toBe('go test ./...');
    expect(describeActivity([msg('assistant', [{ kind: 'thinking', text: 'hmm' }])])?.label).toBe('thinking');
    expect(describeActivity([msg('assistant', [{ kind: 'text', text: 'Done.' }])])).toMatchObject({ label: 'waiting for you', tone: 'waiting' });
    expect(describeActivity([msg('user', [{ kind: 'text', text: 'go' }])])?.label).toBe('reading your prompt');
    expect(describeActivity([msg('tool', [{ kind: 'tool_result', is_error: true, tool_name: 'Bash' }])])?.tone).toBe('error');
  });
  it('skips blank trailing text and handles empty input', () => {
    expect(describeActivity([msg('assistant', [{ kind: 'thinking', text: 'x' }]), msg('assistant', [{ kind: 'text', text: '  ' }])])?.label).toBe('thinking');
    expect(describeActivity([])).toBeNull();
  });
});

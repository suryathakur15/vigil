import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Snippet } from '../search/Snippet';
import { DiffView } from './DiffView';
import { Markdown } from './Markdown';

describe('untrusted content', () => {
  it('Markdown renders raw HTML as text and never creates script, img or handler attributes', () => {
    const { container } = render(
      <Markdown text={'Hello <img src=x onerror="alert(1)"> <script>alert(2)</script>\n\n<iframe src="http://example.invalid"></iframe>\n\n![pixel](http://example.invalid/p.png)\n\n[bad](javascript:alert(3)) [ok](https://example.invalid/a)'} />,
    );
    expect(container.querySelector('script, img, iframe')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.textContent).toContain('<script>alert(2)</script>');
    expect(screen.getByText(/image: pixel/)).toBeInTheDocument();
    const links = [...container.querySelectorAll('a')];
    expect(links.every((a) => !(a.getAttribute('href') ?? '').startsWith('javascript:'))).toBe(true);
    const ok = links.find((a) => a.textContent === 'ok');
    expect(ok).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(ok).toHaveAttribute('target', '_blank');
  });

  it('Markdown renders formatting, tables and code blocks', () => {
    const { container } = render(<Markdown text={'**bold** and `code`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```'} />);
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.querySelector('pre')?.textContent).toBe('const x = 1;');
  });

  it('Snippet highlights with <mark> elements and keeps markup literal', () => {
    const { container } = render(<Snippet text={'see \u0001<b>retry</b>\u0002 <i>now</i>'} />);
    const marks = container.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe('<b>retry</b>');
    expect(container.querySelector('b, i')).toBeNull();
    expect(container.textContent).toBe('see <b>retry</b> <i>now</i>');
  });

  it('DiffView shows counts and line states', () => {
    render(<DiffView before={'a\nb'} after={'a\nc'} path="/Users/dev/x.ts" />);
    expect(screen.getByRole('table', { name: /1 added, 1 removed/ })).toBeInTheDocument();
    expect(screen.getByText('~/x.ts')).toBeInTheDocument();
  });
});

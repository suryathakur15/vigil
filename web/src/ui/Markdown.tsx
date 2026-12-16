import { ImageOff } from 'lucide-react';
import { Children, isValidElement, memo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from './CodeBlock';
import s from './code.module.css';

/**
 * Transcript text is untrusted. react-markdown builds React elements from the
 * Markdown syntax tree and, with no raw-HTML plugin, renders any HTML in the
 * source as literal text. On top of that:
 *  - images are never loaded (a remote image would be an outbound request and
 *    a tracking vector); a placeholder with the alt text is shown instead;
 *  - links open in a new tab with no referrer and no opener;
 *  - react-markdown's default URL transform drops javascript: and data: URLs.
 */

function codeChild(children: ReactNode): { code: string; lang: string } | null {
  const only = Children.toArray(children)[0];
  if (!isValidElement<{ className?: string; children?: ReactNode }>(only)) return null;
  const lang = /language-([\w-]+)/.exec(only.props.className ?? '')?.[1] ?? '';
  const text = Children.toArray(only.props.children)
    .map((c) => (typeof c === 'string' ? c : ''))
    .join('');
  return { code: text.replace(/\n$/, ''), lang };
}

const components: Components = {
  pre({ children }) {
    const c = codeChild(children);
    return c ? <CodeBlock code={c.code} lang={c.lang} clipLines={40} /> : <pre>{children}</pre>;
  },
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </a>
    );
  },
  img({ alt }) {
    return (
      <span className={s.imgStub} title="Images in transcripts are not loaded">
        <ImageOff size={12} aria-hidden />
        {alt ? `image: ${alt}` : 'image'}
      </span>
    );
  },
  table({ children }) {
    return (
      <div className={s.tableWrap}>
        <table>{children}</table>
      </div>
    );
  },
};

const plugins = [remarkGfm];

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className={s.md}>
      <ReactMarkdown remarkPlugins={plugins} components={components} skipHtml={false}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

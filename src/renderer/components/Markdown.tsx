import { isValidElement, useState, type ComponentProps, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** The link as the main process will open it, or null unless it parses and uses exactly `https:`. */
export function httpsUrl(href: string | undefined): string | null {
  if (!href || href.length > 2048) return null;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400';

/**
 * Only a valid `https:` link is clickable, and it is a button: it never navigates the window, it asks the main
 * process to open the address. Any other link is its text, with no address.
 */
export function MarkdownLink({ href, children }: { href?: string | undefined; children?: ReactNode }) {
  const url = httpsUrl(href);
  if (!url) return <span>{children}</span>;
  return (
    <button
      type="button"
      data-testid="md-link"
      data-url={url}
      title={url}
      className={`inline cursor-pointer text-left text-blue-800 underline dark:text-blue-300 ${focus}`}
      onClick={() => void window.sideglass.app.openExternal(url)}
    >
      {children}
    </button>
  );
}

/** Images never load (the policy forbids it anyway): the alt text stands in. */
export function MarkdownImage({ alt }: { alt?: string | undefined }) {
  return <span data-testid="md-image">{alt ? `[image: ${alt}]` : '[image]'}</span>;
}

/** The plain text inside rendered children, for the Copy button of a code block. */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return '';
}

/** The language of a fenced block (`language-go` on its `<code>`), or null. */
function languageOf(node: ReactNode): string | null {
  const first = Array.isArray(node) ? node[0] : node;
  if (!isValidElement(first)) return null;
  const className = (first.props as { className?: string }).className ?? '';
  return /(?:^|\s)language-([^\s]+)/.exec(className)?.[1] ?? null;
}

/** A fenced code block with a Copy button. The button copies the code only, without the final newline. */
export function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const language = languageOf(children);
  const copy = () => {
    const text = textOf(children).replace(/\n$/, '');
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  };
  return (
    <div data-testid="code-block" className="my-2 overflow-hidden rounded bg-neutral-100 dark:bg-neutral-800">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-2 py-0.5 text-xs text-neutral-700 dark:border-neutral-700 dark:text-neutral-300">
        <span data-testid="code-language">{language ?? 'code'}</span>
        <button
          type="button"
          data-testid="code-copy"
          aria-label="Copy code"
          className={`rounded px-1.5 py-0.5 hover:bg-neutral-200 dark:hover:bg-neutral-700 ${focus}`}
          onClick={copy}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-2 font-mono text-xs">{children}</pre>
    </div>
  );
}

type Props<T extends keyof React.JSX.IntrinsicElements> = ComponentProps<T> & { node?: unknown };

const components: Components = {
  a: ({ href, children }: Props<'a'>) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  img: ({ alt }: Props<'img'>) => <MarkdownImage alt={alt} />,
  p: ({ children }: Props<'p'>) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }: Props<'ul'>) => <ul className="my-2 list-disc pl-5">{children}</ul>,
  ol: ({ children }: Props<'ol'>) => <ol className="my-2 list-decimal pl-5">{children}</ol>,
  h1: ({ children }: Props<'h1'>) => <h3 className="mt-3 mb-1 text-base font-semibold">{children}</h3>,
  h2: ({ children }: Props<'h2'>) => <h3 className="mt-3 mb-1 text-base font-semibold">{children}</h3>,
  h3: ({ children }: Props<'h3'>) => <h4 className="mt-3 mb-1 text-sm font-semibold">{children}</h4>,
  blockquote: ({ children }: Props<'blockquote'>) => (
    <blockquote className="my-2 border-l-2 border-neutral-400 pl-3 text-neutral-700 dark:text-neutral-300">
      {children}
    </blockquote>
  ),
  pre: ({ children }: Props<'pre'>) => <CodeBlock>{children}</CodeBlock>,
  code: ({ children, className }: Props<'code'>) => (
    <code className={`font-mono text-[0.9em] ${className ?? ''}`}>{children}</code>
  ),
  table: ({ children }: Props<'table'>) => (
    <div className="my-2 overflow-x-auto">
      <table className="border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }: Props<'th'>) => (
    <th className="border border-neutral-400 px-2 py-1 text-left font-semibold">{children}</th>
  ),
  td: ({ children }: Props<'td'>) => <td className="border border-neutral-400 px-2 py-1">{children}</td>,
};

/** Safe Markdown: raw HTML is dropped, images do not load, and only `https:` links can be opened. */
export function Markdown({ text }: { text: string }) {
  return (
    <div data-testid="markdown" className="wrap-break-word">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

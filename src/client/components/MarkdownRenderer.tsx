import hljs from 'highlight.js';
import { Check, Copy } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

function sanitizeHref(href?: string): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  if (/^(https?:|mailto:)/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

interface HighlightToken {
  type: 'text' | 'span';
  className?: string;
  content: string;
  children?: HighlightToken[];
}

function parseHljsHtmlSafe(html: string): HighlightToken[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<code>${html}</code>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return [{ type: 'text', content: html }];

  const walk = (node: ChildNode): HighlightToken[] => {
    const tokens: HighlightToken[] = [];
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        tokens.push({ type: 'text', content: child.textContent ?? '' });
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        tokens.push({
          type: 'span',
          className: el.getAttribute('class') ?? undefined,
          content: el.textContent ?? '',
          children: walk(el),
        });
      }
    });
    return tokens;
  };

  return walk(root);
}

function renderTokens(tokens: HighlightToken[], keyPrefix: string): ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (token.type === 'text') {
      return token.content;
    }
    return (
      <span key={key} className={token.className}>
        {token.children && token.children.length > 0
          ? renderTokens(token.children, key)
          : token.content}
      </span>
    );
  });
}

function CodeBlock({
  language,
  code,
  showLineNumbers,
}: {
  language: string;
  code: string;
  showLineNumbers: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const highlightedNodes = useMemo(() => {
    try {
      const result =
        language && hljs.getLanguage(language)
          ? hljs.highlight(code, { language })
          : hljs.highlightAuto(code);
      const tokens = parseHljsHtmlSafe(result.value);
      return renderTokens(tokens, 'hl');
    } catch {
      return code;
    }
  }, [code, language]);

  const lines = useMemo(() => code.split('\n'), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[#1E2634] bg-[#0B0E14]">
      <div className="flex items-center justify-between border-b border-[#1E2634] bg-[#11151D] px-3.5 py-2">
        <span className="font-mono text-xs text-[#858FA3]">{language || 'plaintext'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-[#858FA3] transition-colors hover:bg-[#171D27] hover:text-[#E8ECF4] focus-visible:outline-2 focus-visible:outline-[#648BFF]"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#35C98A]" />
              <span className="text-[#35C98A]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy code</span>
            </>
          )}
        </button>
      </div>
      <div className="flex overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed">
        {showLineNumbers && (
          <div
            aria-hidden="true"
            className="mr-4 select-none text-right text-[#4B5568] tabular-nums"
          >
            {lines.map((_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
        )}
        <pre className="m-0 min-w-0 flex-1 overflow-visible bg-transparent p-0">
          <code className="hljs">{highlightedNodes}</code>
        </pre>
      </div>
    </div>
  );
}

export function MarkdownRenderer({
  content,
  showLineNumbers = true,
}: {
  content: string;
  showLineNumbers?: boolean;
}) {
  return (
    <div className="atlas-prose break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            const safeUrl = sanitizeHref(href);
            if (!safeUrl) {
              return <span className="text-[#858FA3] underline decoration-dotted">{children}</span>;
            }
            return (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#648BFF] underline underline-offset-2 hover:text-[#88A5FF]"
              >
                {children}
              </a>
            );
          },
          code({ className, children }) {
            const match = /language-([a-zA-Z0-9_-]+)/.exec(className || '');
            const text = String(children).replace(/\n$/, '');
            const isBlock = Boolean(match) || text.includes('\n');
            if (isBlock) {
              return (
                <CodeBlock
                  language={match?.[1] ?? ''}
                  code={text}
                  showLineNumbers={showLineNumbers}
                />
              );
            }
            return (
              <code className="rounded bg-[#171D27] px-1.5 py-0.5 font-mono text-[0.84em] text-[#E8ECF4] border border-[#1E2634]">
                {children}
              </code>
            );
          },
          pre({ children }) {
            return <>{children}</>;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

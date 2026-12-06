import {
  highlight,
  isHighlightable,
  type HighlightedNode,
} from "@/components/ai-elements/chat-code-lezer";
import { markdownCodeText } from "@/components/ai-elements/markdown-code";
import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type ComponentProps,
  isValidElement,
  memo,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

function extractLanguage(className?: string): string | null {
  const match = className?.match(/language-([\w-]+)/);
  return match?.[1]?.toLowerCase() ?? null;
}

export function MarkdownPre({
  children,
}: ComponentProps<"pre"> & { node?: unknown }) {
  let lang: string | null = null;
  let content: ReactNode = children;

  if (
    isValidElement<{ className?: string; children?: ReactNode }>(children)
  ) {
    lang = extractLanguage(children.props.className);
    content = children.props.children;
  }

  const code = markdownCodeText(content).replace(/\n$/, "");
  return <MarkdownFencedCode code={code} lang={lang} />;
}

export function MarkdownInlineCode({
  className,
  children,
  node: _node,
  ...rest
}: ComponentProps<"code"> & { node?: unknown }) {
  const lang = extractLanguage(className);
  if (lang) {
    const code = markdownCodeText(children).replace(/\n$/, "");
    return <MarkdownFencedCode code={code} lang={lang} />;
  }

  return (
    <code
      className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-foreground"
      {...rest}
    >
      {children}
    </code>
  );
}

function MarkdownFencedCode({
  code,
  lang,
}: {
  code: string;
  lang: string | null;
}) {
  const label = lang || "text";
  return (
    <div className="not-prose my-4 overflow-hidden rounded-lg border border-border bg-muted">
      <div className="flex h-8 items-center justify-between gap-2 border-b border-border/80 bg-muted/60 px-3">
        <span className="font-mono text-[11px] text-muted-foreground">
          {label}
        </span>
        <CopyCodeButton text={code} />
      </div>
      <div className="overflow-x-auto">
        {lang && isHighlightable(lang) ? (
          <HighlightedCode code={code} lang={lang} />
        ) : (
          <pre className="m-0 px-3.5 py-3 font-mono text-[12.5px] leading-[1.6] text-foreground">
            {code}
          </pre>
        )}
      </div>
    </div>
  );
}

const HighlightedCode = memo(function HighlightedCode({
  code,
  lang,
}: {
  code: string;
  lang: string;
}) {
  const [nodes, setNodes] = useState<HighlightedNode[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    highlight(code, lang)
      .then((result) => {
        if (!cancelled) setNodes(result);
      })
      .catch(() => {
        if (!cancelled) setNodes(null);
      });
    return () => {
      cancelled = true;
    };
  }, [code, lang]);

  if (!nodes) {
    return (
      <pre className="m-0 px-3.5 py-3 font-mono text-[12.5px] leading-[1.6] text-foreground">
        {code}
      </pre>
    );
  }

  return (
    <pre className="m-0 px-3.5 py-3 font-mono text-[12.5px] leading-[1.6] text-foreground">
      {nodes.map((node, index) =>
        node.kind === "break" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: syntax tokens are immutable per highlight run
          <span key={index}>{"\n"}</span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: syntax tokens are immutable per highlight run
          <span key={index} className={node.cls || undefined}>
            {node.value}
          </span>
        ),
      )}
    </pre>
  );
});

function CopyCodeButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number>(0);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const copy = async () => {
    if (!navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      timerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard failures
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label="Copy code"
      className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
    >
      <HugeiconsIcon
        icon={copied ? Tick02Icon : Copy01Icon}
        size={12}
        strokeWidth={1.75}
      />
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

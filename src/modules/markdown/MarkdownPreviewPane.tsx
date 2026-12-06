import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { hostIdForEnv, sshRpc } from "@/modules/ai/lib/native";
import { currentWorkspaceEnv, type WorkspaceEnv } from "@/modules/workspace";
import { Alert02Icon, File02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Streamdown } from "streamdown";
import { MarkdownInlineCode, MarkdownPre } from "./MarkdownCodeBlock";
import { MarkdownLink } from "./MarkdownLink";
import { MarkdownViewToggle } from "./MarkdownViewToggle";

type ReadResult =
  | { kind: "text"; content: string; size: number }
  | { kind: "binary"; size: number }
  | { kind: "toolarge"; size: number; limit: number };

type Status =
  | { kind: "loading" }
  | { kind: "ready"; content: string }
  | { kind: "binary" }
  | { kind: "toolarge"; size: number; limit: number }
  | { kind: "error"; message: string };

type Props = {
  path: string;
  /** Owning tab's env - background previews read their own host. */
  env?: WorkspaceEnv;
  visible: boolean;
  onSetView: (mode: "rendered" | "raw") => void;
};

const components = {
  a: MarkdownLink,
  pre: MarkdownPre,
  code: MarkdownInlineCode,
};

function splitPath(fullPath: string): { name: string; dir: string } {
  const normalized = fullPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return { name: normalized, dir: "" };
  return {
    name: normalized.slice(idx + 1) || normalized,
    dir: normalized.slice(0, idx),
  };
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const MARKDOWN_PROSE_CLASS = cn(
  "select-text text-[14px] leading-[1.65] text-foreground",
  "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
  "[&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:border-b [&_h1]:border-border [&_h1]:pb-2 [&_h1]:text-[20px] [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:text-foreground",
  "[&_h2]:mt-6 [&_h2]:mb-2.5 [&_h2]:text-[16px] [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-foreground",
  "[&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-[14px] [&_h3]:font-semibold [&_h3]:text-foreground",
  "[&_h4]:mt-4 [&_h4]:mb-1.5 [&_h4]:text-[13px] [&_h4]:font-semibold [&_h4]:text-foreground",
  "[&_p]:my-3 [&_p]:text-[14px] [&_p]:leading-[1.65]",
  "[&_ul]:my-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5",
  "[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5",
  "[&_li]:leading-[1.65]",
  "[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
  "[&_hr]:my-6 [&_hr]:border-border",
  "[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-[13px]",
  "[&_th]:border-b [&_th]:border-border [&_th]:bg-muted/40 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-medium [&_th]:text-foreground",
  "[&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-2 [&_td]:text-foreground/90",
  "[&_img]:my-4 [&_img]:max-w-full [&_img]:rounded-lg [&_img]:border [&_img]:border-border",
);

export function MarkdownPreviewPane({ path, env, visible, onSetView }: Props) {
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const hostId = hostIdForEnv(env);
  const { name, dir } = splitPath(path);

  useEffect(() => {
    let cancelled = false;
    setStatus({ kind: "loading" });
    (hostId
      ? sshRpc<ReadResult>("fs_read_file", { path, force: false }, hostId)
      : invoke<ReadResult>("fs_read_file", {
          path,
          workspace: currentWorkspaceEnv(),
        }))
      .then((res) => {
        if (cancelled) return;
        if (res.kind === "text") {
          setStatus({ kind: "ready", content: res.content });
        } else if (res.kind === "binary") {
          setStatus({ kind: "binary" });
        } else {
          setStatus({ kind: "toolarge", size: res.size, limit: res.limit });
        }
      })
      .catch((e) => {
        if (!cancelled) setStatus({ kind: "error", message: String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, hostId]);

  return (
    <div
      className={cn(
        "relative flex h-full w-full flex-col overflow-hidden bg-background",
        !visible && "pointer-events-none",
      )}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="shrink-0 text-[13px] font-semibold text-foreground"
            title={path}
          >
            {name}
          </span>
          {dir ? (
            <span
              className="truncate font-mono text-[12px] text-muted-foreground"
              title={dir}
            >
              {dir}
            </span>
          ) : null}
        </div>
        <MarkdownViewToggle mode="rendered" onChange={onSetView} inline />
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {status.kind === "loading" && (
          <div className="flex h-full items-center justify-center gap-2 text-[12px] text-muted-foreground">
            <Spinner className="size-3.5 text-muted-foreground" />
            <span>Loading...</span>
          </div>
        )}
        {status.kind === "error" && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/60 text-destructive">
              <HugeiconsIcon icon={Alert02Icon} size={16} strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <p className="text-[14px] font-medium text-foreground">
                Unable to read file
              </p>
              <p className="max-w-md text-[12px] leading-relaxed text-muted-foreground">
                {status.message}
              </p>
            </div>
          </div>
        )}
        {status.kind === "binary" && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground">
              <HugeiconsIcon icon={File02Icon} size={16} strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <p className="text-[14px] font-medium text-foreground">
                Binary file
              </p>
              <p className="text-[12px] text-muted-foreground">
                This file cannot be rendered as markdown.
              </p>
            </div>
          </div>
        )}
        {status.kind === "toolarge" && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground">
              <HugeiconsIcon icon={File02Icon} size={16} strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <p className="text-[14px] font-medium text-foreground">
                File too large to render
              </p>
              <p className="text-[12px] text-muted-foreground">
                {formatBytes(status.size)} exceeds the{" "}
                {formatBytes(status.limit)} preview limit.
              </p>
            </div>
          </div>
        )}
        {status.kind === "ready" && (
          <div className="mx-auto max-w-[740px] px-8 py-6">
            <Streamdown
              className={MARKDOWN_PROSE_CLASS}
              components={components}
              mode="static"
              parseIncompleteMarkdown={false}
            >
              {status.content}
            </Streamdown>
          </div>
        )}
      </div>
    </div>
  );
}

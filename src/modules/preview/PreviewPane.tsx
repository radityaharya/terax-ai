import { Button } from "@/components/ui/button";
import {
  Alert02Icon,
  Cancel01Icon,
  Globe02Icon,
  InformationCircleIcon,
  LinkSquare02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  PreviewAddressBar,
  type PreviewAddressBarHandle,
} from "./PreviewAddressBar";
import { loopbackPreviewOrigin } from "./lib/previewUrl";

export type PreviewPaneHandle = {
  reload: () => void;
  focusAddressBar: () => void;
  getUrl: () => string;
};

type Props = {
  url: string;
  visible: boolean;
  onUrlChange: (url: string) => void;
};

// Tear the iframe down after this much invisibility - a background dev
// server page can hold hundreds of MB inside the WebView.
const SUSPEND_AFTER_MS = 30_000;

export const PreviewPane = forwardRef<PreviewPaneHandle, Props>(
  function PreviewPane({ url, visible, onUrlChange }, ref) {
    // `nonce` is part of the iframe `key`. Bumping it remounts the iframe,
    // which is the only reliable cross-origin reload (calling
    // contentWindow.location.reload() throws on cross-origin frames).
    const [nonce, setNonce] = useState(0);
    const [loaded, setLoaded] = useState(visible);
    const [dismissedCookieOrigin, setDismissedCookieOrigin] = useState<
      string | null
    >(null);
    const addressRef = useRef<PreviewAddressBarHandle>(null);

    useEffect(() => {
      if (visible) {
        setLoaded(true);
        return;
      }
      const t = setTimeout(() => setLoaded(false), SUSPEND_AFTER_MS);
      return () => clearTimeout(t);
    }, [visible]);

    useImperativeHandle(
      ref,
      () => ({
        reload: () => {
          setLoaded(true);
          setNonce((n) => n + 1);
        },
        focusAddressBar: () => addressRef.current?.focus(),
        getUrl: () => url,
      }),
      [url],
    );

    const cookieOrigin = loopbackPreviewOrigin(url);
    const showXfoHint = url ? cookieOrigin === null : false;
    const showCookieHint =
      cookieOrigin !== null && cookieOrigin !== dismissedCookieOrigin;

    return (
      <div
        className="flex h-full w-full flex-col overflow-hidden bg-background"
        style={{
          visibility: visible ? "visible" : "hidden",
          pointerEvents: visible ? "auto" : "none",
        }}
      >
        <PreviewAddressBar
          ref={addressRef}
          url={url}
          onSubmit={onUrlChange}
          onReload={() => setNonce((n) => n + 1)}
        />
        {showXfoHint ? (
          <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-muted/40 px-3 text-[12px] text-muted-foreground">
            <HugeiconsIcon
              icon={Alert02Icon}
              size={14}
              strokeWidth={1.75}
              className="shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span className="truncate">
              Many public sites refuse to embed (X-Frame-Options). If the page
              is blank, open it externally.
            </span>
          </div>
        ) : null}
        {showCookieHint ? (
          <div
            role="note"
            className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-muted/40 px-3 text-[12px] text-muted-foreground"
          >
            <HugeiconsIcon
              icon={InformationCircleIcon}
              size={14}
              strokeWidth={1.75}
              className="shrink-0 text-muted-foreground"
            />
            <span
              className="min-w-0 flex-1 truncate"
              title="Cookie-based sign-in may not work in the sandboxed preview."
            >
              Cookie-based sign-in may not work in preview.
            </span>
            <button
              type="button"
              onClick={() => void openUrl(url).catch(console.error)}
              className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent/60"
            >
              <HugeiconsIcon
                icon={LinkSquare02Icon}
                size={12}
                strokeWidth={1.75}
              />
              Open in browser
            </button>
            <button
              type="button"
              aria-label="Dismiss cookie sign-in notice"
              title="Dismiss"
              onClick={() => setDismissedCookieOrigin(cookieOrigin)}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={1.75} />
            </button>
          </div>
        ) : null}
        <div
          className={
            url
              ? "relative min-h-0 flex-1 bg-white"
              : "relative min-h-0 flex-1 bg-background"
          }
        >
          {url ? (
            loaded ? (
              <iframe
                key={`${url}#${nonce}`}
                src={url}
                title="Preview"
                className="h-full w-full border-0"
                // sandbox grants the bare minimum for a dev preview: scripts,
                // same-origin (cookies/storage for the previewed app), forms,
                // popups for "open in new tab". Critically OMITS
                // `allow-top-navigation*` - without it the iframe cannot
                // navigate the parent Tauri webview to an attacker origin,
                // which would otherwise expose `window.__TAURI__` IPC.
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
                referrerPolicy="no-referrer"
                allow="clipboard-read; clipboard-write; fullscreen"
              />
            ) : (
              <SuspendedState
                onReload={() => {
                  setLoaded(true);
                  setNonce((n) => n + 1);
                }}
              />
            )
          ) : (
            <EmptyState />
          )}
        </div>
      </div>
    );
  },
);

function SuspendedState({ onReload }: { onReload: () => void }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground">
        <HugeiconsIcon icon={Globe02Icon} size={16} strokeWidth={1.75} />
      </div>
      <div className="space-y-1">
        <p className="text-[14px] font-medium text-foreground">
          Preview suspended
        </p>
        <p className="max-w-xs text-[12px] leading-relaxed text-muted-foreground">
          Released to free memory after sitting in the background.
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onReload}
        className="h-8 rounded-md border-border px-3 text-[12px]"
      >
        Reload
      </Button>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground">
        <HugeiconsIcon icon={Globe02Icon} size={16} strokeWidth={1.75} />
      </div>
      <div className="space-y-1">
        <p className="text-[14px] font-medium text-foreground">
          Nothing to preview yet
        </p>
        <p className="max-w-sm text-[12px] leading-relaxed text-muted-foreground">
          Enter a URL above or open the{" "}
          <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            Ports
          </span>{" "}
          menu to connect to a running dev server. Public sites often block
          embedding; open them externally if you see a blank page.
        </p>
      </div>
    </div>
  );
}

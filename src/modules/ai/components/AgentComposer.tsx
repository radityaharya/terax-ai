import { Button } from "@/components/ui/button";
import { ACCEPTED_FILES, useComposer } from "@/modules/ai/lib/composer";
import {
  Add01Icon,
  ArrowUpIcon,
  StopCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { isAcpModelId } from "@/modules/acp/modelId";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { useRef } from "react";
import { AcpConfigPickers } from "./AcpConfigPickers";
import { AgentSwitcher } from "./AgentSwitcher";
import { AiComposerInput } from "./AiComposerInput";
import { ModelDropdown } from "./AiStatusBarControls";
import { ChipsRow } from "./ChipsRow";

export function AgentComposer() {
  const c = useComposer();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sessionId = useChatStore((s) => s.activeSessionId);
  // Terax's own personas don't apply to an external coding agent; its own
  // model / effort / mode pickers take that slot instead.
  const acpSelected = useChatStore((s) => isAcpModelId(s.selectedModelId));

  return (
    <div className="shrink-0 px-3 pb-3 pt-2">
      <div className="@container flex flex-col gap-1.5 rounded-xl border border-border bg-card p-2.5 shadow-sm transition-colors focus-within:border-ring/60">
        <ChipsRow
          files={c.files}
          onRemoveFile={c.removeFile}
          snippets={c.pickedSnippets}
          onRemoveSnippet={(id) => {
            const snip = c.pickedSnippets.find((s) => s.id === id);
            c.removeSnippet(id);
            if (!snip) return;
            const re = new RegExp(`(^|\\s)#${snip.handle}\\b ?`);
            c.setValue((v) => v.replace(re, (_m, lead: string) => lead));
          }}
          commands={c.pickedCommands}
          onRemoveCommand={(name) => c.removeCommand(name)}
        />
        <AiComposerInput />
        <div className="flex min-w-0 items-center justify-between gap-1.5 pt-0.5">
          <div className="flex min-w-0 flex-1 items-center gap-0.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_FILES}
              className="hidden"
              onChange={(e) => {
                void c.addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title="Attach file or image"
              aria-label="Attach file or image"
              onClick={() => fileInputRef.current?.click()}
              disabled={c.isBusy}
              className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            >
              <HugeiconsIcon icon={Add01Icon} size={15} strokeWidth={1.75} />
            </Button>
            {acpSelected ? null : <AgentSwitcher />}
            <ModelDropdown />
            {acpSelected && sessionId ? (
              <AcpConfigPickers chatSessionId={sessionId} />
            ) : null}
          </div>
          {c.isBusy ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={c.stop}
              className="size-7 shrink-0 rounded-md bg-secondary text-secondary-foreground hover:bg-accent"
              aria-label="Stop"
              title="Stop"
            >
              <HugeiconsIcon
                icon={StopCircleIcon}
                size={15}
                strokeWidth={1.75}
              />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon"
              onClick={c.submit}
              disabled={!c.canSend}
              className="size-7 shrink-0 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
              aria-label="Send"
              title="Send (Enter)"
            >
              <HugeiconsIcon icon={ArrowUpIcon} size={15} strokeWidth={2} />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

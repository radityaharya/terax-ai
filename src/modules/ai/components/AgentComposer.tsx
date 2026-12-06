import { Button } from "@/components/ui/button";
import { useComposer, ACCEPTED_FILES } from "@/modules/ai/lib/composer";
import {
  Add01Icon,
  ArrowUpIcon,
  StopCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef } from "react";
import { AiComposerInput } from "./AiComposerInput";
import { ChipsRow } from "./ChipsRow";
import { ModelDropdown } from "./AiStatusBarControls";

export function AgentComposer() {
  const c = useComposer();
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="shrink-0 px-3 pb-3 pt-2">
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-2.5 shadow-sm">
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
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-0.5">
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
              onClick={() => fileInputRef.current?.click()}
              disabled={c.isBusy}
              className="size-6 rounded-md text-muted-foreground hover:text-foreground"
            >
              <HugeiconsIcon icon={Add01Icon} size={14} strokeWidth={1.75} />
            </Button>
            <ModelDropdown />
          </div>
          {c.isBusy ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={c.stop}
              className="size-6"
              aria-label="Stop"
              title="Stop"
            >
              <HugeiconsIcon
                icon={StopCircleIcon}
                size={14}
                strokeWidth={1.75}
              />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon"
              onClick={c.submit}
              disabled={!c.canSend}
              className="size-6 rounded-md"
              aria-label="Send"
              title="Send (Enter)"
            >
              <HugeiconsIcon icon={ArrowUpIcon} size={14} strokeWidth={1.75} />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

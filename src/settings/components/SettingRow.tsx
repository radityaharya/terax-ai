import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

type RowProps = {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** One row of a `SettingsGroup`: title + description left, control right. */
export function SettingRow({
  title,
  description,
  children,
  className,
}: RowProps) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-6 px-4 py-3",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] leading-snug font-medium">{title}</span>
        {description ? (
          <span className="text-[12px] leading-relaxed text-muted-foreground">
            {description}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

type BlockProps = {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** Full-width row for wide controls (textareas, lists, sliders). */
export function SettingBlock({
  title,
  description,
  action,
  children,
  className,
}: BlockProps) {
  return (
    <div className={cn("flex flex-col gap-3 px-4 py-3", className)}>
      {title || description || action ? (
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            {title ? (
              <span className="text-[13px] leading-snug font-medium">
                {title}
              </span>
            ) : null}
            {description ? (
              <span className="text-[12px] leading-relaxed text-muted-foreground">
                {description}
              </span>
            ) : null}
          </div>
          {action ? (
            <div className="flex shrink-0 items-center gap-2">{action}</div>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

type HeadingProps = {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
};

export function GroupHeading({ title, description, action }: HeadingProps) {
  return (
    <div className="flex min-h-7 items-end justify-between gap-3 px-0.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          {title}
        </h3>
        {description ? (
          <p className="text-[12px] text-muted-foreground/80">{description}</p>
        ) : null}
      </div>
      {action ? (
        <div className="flex shrink-0 items-center gap-1.5">{action}</div>
      ) : null}
    </div>
  );
}

type GroupProps = {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** Card of rows separated by 1px borders, with an optional heading above. */
export function SettingsGroup({
  title,
  description,
  action,
  children,
  className,
}: GroupProps) {
  return (
    <section className={cn("flex flex-col gap-2", className)}>
      {title || action ? (
        <GroupHeading
          title={title}
          description={description}
          action={action}
        />
      ) : null}
      <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/60 bg-card/40">
        {children}
      </div>
    </section>
  );
}

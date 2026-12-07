import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { fmtShortcut, MOD_KEY } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { type AcpAgentConfig, useAcpAgents } from "@/modules/acp/config";
import {
  acpAgentIdForSelection,
  acpModelId,
  formatAcpAgentLabel,
  isEnabledAcpAgent,
  workspaceLocationLabel,
} from "@/modules/acp/modelId";
import { AgentIcon } from "@/modules/agents/lib/agentIcon";
import {
  type CustomEndpoint,
  type EndpointModel,
  endpointIdForSelection,
  modelIdForSelection,
  modelSelectionKey,
} from "@/modules/ai/config";
import { useEndpointCatalog } from "@/modules/ai/lib/endpointCatalog";
import {
  detectProviderId,
  labLogoUrl,
  providerLogoUrl,
} from "@/modules/ai/lib/modelMetadata";
import {
  pushRecentModel,
  toggleFavoriteModel,
} from "@/modules/ai/lib/modelPrefs";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { useHostStore } from "@/modules/hosts";
import { openSettingsWindow } from "@/modules/settings/openSettingsWindow";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { setDefaultModel } from "@/modules/settings/store";
import { useWorkspaceEnvStore } from "@/modules/workspace";
import {
  ArrowDown01Icon,
  Message01Icon,
  PlugIcon,
  Search01Icon,
  Settings01Icon,
  StarIcon,
  Tick01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useMemo, useRef, useState } from "react";

export function AiStatusBarControls({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={open}
      className={cn(
        "flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] transition-colors",
        open
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
      title={`${open ? "Close" : "Open"} agent (${fmtShortcut(MOD_KEY, "I")})`}
    >
      <HugeiconsIcon icon={Message01Icon} size={14} strokeWidth={1.75} />
      <span>Agent</span>
    </button>
  );
}

type Tab = "all" | "favorites" | "recent";

type FlatOption =
  | { kind: "acp"; key: string; agent: AcpAgentConfig }
  | {
      kind: "model";
      key: string;
      endpoint: CustomEndpoint;
      model: EndpointModel;
    };

export function ModelDropdown() {
  const selected = useChatStore((s) => s.selectedModelId);
  const setSelected = useChatStore((s) => s.setSelectedModelId);
  const endpointKeys = useChatStore((s) => s.customEndpointKeys);
  const favoriteIds = usePreferencesStore((s) => s.favoriteModelIds);
  const recentIds = usePreferencesStore((s) => s.recentModelIds);
  const endpoints = usePreferencesStore((s) => s.customEndpoints);
  const acpAgents = useAcpAgents();
  const workspaceEnv = useWorkspaceEnvStore((s) => s.env);
  const sshHosts = useHostStore((s) => s.hosts);
  const catalog = useEndpointCatalog((s) => s.entries);
  const loading = useEndpointCatalog((s) => s.loading);
  const loadCatalog = useEndpointCatalog((s) => s.load);

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    for (const ep of endpoints) {
      void loadCatalog(ep, endpointKeys[ep.id] ?? null);
    }
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }, [open, endpoints, endpointKeys, loadCatalog]);

  const enabledAcpAgents = useMemo(
    () => acpAgents.filter(isEnabledAcpAgent),
    [acpAgents],
  );

  const locationLabel = useMemo(
    () => workspaceLocationLabel(workspaceEnv, sshHosts),
    [workspaceEnv, sshHosts],
  );

  const selectedAcpId = acpAgentIdForSelection(selected);
  const currentAcpAgent = selectedAcpId
    ? enabledAcpAgents.find((a) => a.id === selectedAcpId)
    : undefined;
  const selectedEndpointId = endpointIdForSelection(selected);
  const currentEndpoint = endpoints.find((e) => e.id === selectedEndpointId);
  const currentTitle = currentAcpAgent
    ? formatAcpAgentLabel(
        currentAcpAgent.name || currentAcpAgent.command,
        locationLabel,
      )
    : null;
  // In the composer the agent's own model/effort/mode pickers sit beside this
  // one, so the trigger shows just the agent; the host stays in the tooltip.
  const currentLabel = currentAcpAgent
    ? currentAcpAgent.name || currentAcpAgent.command
    : modelIdForSelection(selected) ||
      currentEndpoint?.name ||
      "No model selected";

  const filteredAcpAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    let rows = [...enabledAcpAgents];
    if (tab === "favorites") {
      rows = rows.filter((a) => favoriteIds.includes(acpModelId(a.id)));
    } else if (tab === "recent") {
      const order = new Map(recentIds.map((id, i) => [id, i]));
      rows = rows
        .filter((a) => order.has(acpModelId(a.id)))
        .sort(
          (a, b) =>
            (order.get(acpModelId(a.id)) ?? 0) -
            (order.get(acpModelId(b.id)) ?? 0),
        );
    }
    if (q) {
      const locLower = locationLabel.toLowerCase();
      rows = rows.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.command.toLowerCase().includes(q) ||
          locLower.includes(q) ||
          "coding agents".includes(q),
      );
    }
    return rows;
  }, [enabledAcpAgents, favoriteIds, locationLabel, recentIds, search, tab]);

  const endpointGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const recentOrder = new Map(recentIds.map((id, i) => [id, i]));
    const out: Array<{ endpoint: CustomEndpoint; models: EndpointModel[] }> =
      [];

    for (const ep of endpoints) {
      let models = [...(catalog[ep.id]?.models ?? [])];
      if (tab === "favorites") {
        models = models.filter((m) =>
          favoriteIds.includes(modelSelectionKey(ep.id, m.id)),
        );
      } else if (tab === "recent") {
        models = models
          .filter((m) => recentOrder.has(modelSelectionKey(ep.id, m.id)))
          .sort(
            (a, b) =>
              (recentOrder.get(modelSelectionKey(ep.id, a.id)) ?? 0) -
              (recentOrder.get(modelSelectionKey(ep.id, b.id)) ?? 0),
          );
      }
      if (q) {
        const epName = (ep.name || ep.baseURL).toLowerCase();
        models = models.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            m.label.toLowerCase().includes(q) ||
            epName.includes(q),
        );
      }
      if (models.length > 0) {
        out.push({ endpoint: ep, models });
      }
    }
    return out;
  }, [catalog, endpoints, favoriteIds, recentIds, search, tab]);

  const flatOptions = useMemo<FlatOption[]>(() => {
    const list: FlatOption[] = [];
    for (const agent of filteredAcpAgents) {
      list.push({ kind: "acp", key: acpModelId(agent.id), agent });
    }
    for (const group of endpointGroups) {
      for (const model of group.models) {
        list.push({
          kind: "model",
          key: modelSelectionKey(group.endpoint.id, model.id),
          endpoint: group.endpoint,
          model,
        });
      }
    }
    return list;
  }, [filteredAcpAgents, endpointGroups]);

  useEffect(() => {
    const el = rowRefs.current[activeIndex];
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const pick = (endpoint: CustomEndpoint, model: EndpointModel) => {
    const selection = modelSelectionKey(endpoint.id, model.id);
    setSelected(selection);
    void setDefaultModel(selection);
    void pushRecentModel(selection);
    setOpen(false);
  };

  const pickAcp = (agent: AcpAgentConfig) => {
    const selection = acpModelId(agent.id);
    setSelected(selection);
    void setDefaultModel(selection);
    void pushRecentModel(selection);
    setOpen(false);
  };

  const pickOption = (opt: FlatOption) => {
    if (opt.kind === "acp") {
      pickAcp(opt.agent);
    } else {
      pick(opt.endpoint, opt.model);
    }
  };

  const isLoading = Object.values(loading).some(Boolean);
  let rowCursor = -1;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setActiveIndex(0);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-7 min-w-0 max-w-full shrink items-center gap-1 overflow-hidden rounded-md px-1.5",
            "text-[12px] font-normal text-muted-foreground transition-colors",
            "hover:bg-accent/60 hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          )}
          title={`Model: ${currentTitle ?? currentLabel}`}
        >
          <span className="min-w-0 truncate">{currentLabel}</span>
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            size={12}
            strokeWidth={1.75}
            className="shrink-0 opacity-70"
          />
        </button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        className="w-[20rem] max-w-[calc(100vw-1rem)] gap-0 overflow-hidden rounded-lg border border-border bg-popover p-0 shadow-lg ring-0"
      >
        <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
          <HugeiconsIcon
            icon={Search01Icon}
            size={14}
            strokeWidth={1.75}
            className="shrink-0 text-muted-foreground"
          />
          <input
            ref={searchInputRef}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) =>
                  Math.min(i + 1, Math.max(0, flatOptions.length - 1)),
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                const target = flatOptions[activeIndex];
                if (target) {
                  e.preventDefault();
                  pickOption(target);
                }
              }
            }}
            placeholder="Search models or coding agents..."
            className="w-full bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>

        <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
          <TabButton
            label="All"
            active={tab === "all"}
            onClick={() => {
              setTab("all");
              setActiveIndex(0);
            }}
          />
          <TabButton
            label="Favorites"
            active={tab === "favorites"}
            onClick={() => {
              setTab("favorites");
              setActiveIndex(0);
            }}
            count={favoriteIds.length || undefined}
          />
          <TabButton
            label="Recent"
            active={tab === "recent"}
            onClick={() => {
              setTab("recent");
              setActiveIndex(0);
            }}
            count={recentIds.length || undefined}
          />
        </div>

        <div className="max-h-80 overflow-y-auto p-1">
          {endpoints.length === 0 && enabledAcpAgents.length === 0 ? (
            <EmptyEndpointCTA onOpen={() => setOpen(false)} />
          ) : flatOptions.length === 0 ? (
            <div className="flex items-center justify-center gap-2 px-3 py-8 text-[12px] text-muted-foreground">
              {isLoading ? (
                <>
                  <Spinner className="size-3.5" />
                  <span>Loading models...</span>
                </>
              ) : tab === "favorites" ? (
                "No favorites yet. Star a model or coding agent to pin it."
              ) : tab === "recent" ? (
                "No recently used models or coding agents."
              ) : (
                "No matching models or coding agents."
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredAcpAgents.length > 0 ? (
                <div>
                  <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
                    Coding agents
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {filteredAcpAgents.map((agent) => {
                      rowCursor += 1;
                      const idx = rowCursor;
                      const selectionKey = acpModelId(agent.id);
                      return (
                        <AcpAgentRow
                          key={selectionKey}
                          rowRef={(el) => {
                            rowRefs.current[idx] = el;
                          }}
                          agent={agent}
                          locationLabel={locationLabel}
                          selected={selectionKey === selected}
                          highlighted={idx === activeIndex}
                          favorite={favoriteIds.includes(selectionKey)}
                          onHover={() => setActiveIndex(idx)}
                          onPick={() => pickAcp(agent)}
                          onToggleFavorite={() =>
                            void toggleFavoriteModel(selectionKey)
                          }
                        />
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {endpointGroups.map(({ endpoint, models }) => (
                <div key={endpoint.id}>
                  <div className="flex items-center gap-1.5 px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
                    <ModelLogo
                      providerId={detectProviderId(endpoint.baseURL)}
                      size={12}
                    />
                    <span className="truncate">
                      {endpoint.name || endpoint.baseURL || "Endpoint"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {models.map((model) => {
                      rowCursor += 1;
                      const idx = rowCursor;
                      const selectionKey = modelSelectionKey(
                        endpoint.id,
                        model.id,
                      );
                      return (
                        <ModelRow
                          key={`${endpoint.id}:${model.id}`}
                          rowRef={(el) => {
                            rowRefs.current[idx] = el;
                          }}
                          model={model}
                          selected={selectionKey === selected}
                          highlighted={idx === activeIndex}
                          favorite={favoriteIds.includes(selectionKey)}
                          onHover={() => setActiveIndex(idx)}
                          onPick={() => pick(endpoint, model)}
                          onToggleFavorite={() =>
                            void toggleFavoriteModel(selectionKey)
                          }
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {endpoints.length > 0 || enabledAcpAgents.length > 0 ? (
          <div className="border-t border-border p-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                void openSettingsWindow("models");
              }}
              className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <HugeiconsIcon
                icon={Settings01Icon}
                size={14}
                strokeWidth={1.75}
              />
              <span>Manage providers and agents...</span>
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function EmptyEndpointCTA({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={() => {
        onOpen();
        void openSettingsWindow("models");
      }}
      className="group m-1 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-md border border-dashed border-border bg-muted/30 px-3 py-2.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
    >
      <HugeiconsIcon icon={Settings01Icon} size={14} strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">
        Add a provider or coding agent
      </span>
      <span className="shrink-0 text-[11px] font-medium text-foreground">
        Open
      </span>
    </button>
  );
}

function TabButton({
  label,
  active,
  count,
  onClick,
}: {
  label: string;
  active: boolean;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] transition-colors",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <span>{label}</span>
      {count != null ? (
        <span className="text-[11px] tabular-nums text-muted-foreground">
          {count}
        </span>
      ) : null}
    </button>
  );
}

function AcpAgentRow({
  rowRef,
  agent,
  locationLabel,
  selected,
  highlighted,
  favorite,
  onHover,
  onPick,
  onToggleFavorite,
}: {
  rowRef: (el: HTMLDivElement | null) => void;
  agent: AcpAgentConfig;
  locationLabel: string;
  selected: boolean;
  highlighted: boolean;
  favorite: boolean;
  onHover: () => void;
  onPick: () => void;
  onToggleFavorite: () => void;
}) {
  const displayName = agent.name.trim() || agent.command;
  const fullLabel = formatAcpAgentLabel(displayName, locationLabel);
  return (
    <div
      ref={rowRef}
      className={cn(
        "group flex h-8 items-center gap-1.5 rounded-md px-2 transition-colors",
        selected
          ? "bg-accent text-foreground"
          : highlighted
            ? "bg-accent/60 text-foreground"
            : "text-foreground/90 hover:bg-accent/60",
      )}
    >
      <button
        type="button"
        onMouseEnter={onHover}
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite();
        }}
        title={favorite ? "Unfavorite" : "Favorite"}
        aria-label={favorite ? "Unfavorite" : "Favorite"}
        className={cn(
          "shrink-0 rounded-sm p-0.5 transition-colors",
          favorite
            ? "text-amber-500"
            : "text-muted-foreground/40 hover:text-amber-500",
        )}
      >
        <HugeiconsIcon
          icon={StarIcon}
          size={13}
          strokeWidth={favorite ? 2 : 1.75}
          className={favorite ? "fill-amber-500" : ""}
        />
      </button>

      <button
        type="button"
        onMouseEnter={onHover}
        onClick={onPick}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        <AgentIcon
          agent={agent.preset ?? displayName}
          size={14}
          className="shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 truncate text-[13px]">{fullLabel}</span>
        {selected ? (
          <HugeiconsIcon
            icon={Tick01Icon}
            size={14}
            strokeWidth={2}
            className="shrink-0 text-foreground"
          />
        ) : null}
      </button>
    </div>
  );
}

function ModelRow({
  rowRef,
  model,
  selected,
  highlighted,
  favorite,
  onHover,
  onPick,
  onToggleFavorite,
}: {
  rowRef: (el: HTMLDivElement | null) => void;
  model: EndpointModel;
  selected: boolean;
  highlighted: boolean;
  favorite: boolean;
  onHover: () => void;
  onPick: () => void;
  onToggleFavorite: () => void;
}) {
  return (
    <div
      ref={rowRef}
      className={cn(
        "group flex h-8 items-center gap-1.5 rounded-md px-2 transition-colors",
        selected
          ? "bg-accent text-foreground"
          : highlighted
            ? "bg-accent/60 text-foreground"
            : "text-foreground/90 hover:bg-accent/60",
      )}
    >
      <button
        type="button"
        onMouseEnter={onHover}
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite();
        }}
        title={favorite ? "Unfavorite" : "Favorite"}
        aria-label={favorite ? "Unfavorite" : "Favorite"}
        className={cn(
          "shrink-0 rounded-sm p-0.5 transition-colors",
          favorite
            ? "text-amber-500"
            : "text-muted-foreground/40 hover:text-amber-500",
        )}
      >
        <HugeiconsIcon
          icon={StarIcon}
          size={13}
          strokeWidth={favorite ? 2 : 1.75}
          className={favorite ? "fill-amber-500" : ""}
        />
      </button>

      <button
        type="button"
        onMouseEnter={onHover}
        onClick={onPick}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        <ModelLogo lab={model.lab} size={14} />
        <span className="min-w-0 flex-1 truncate text-[13px]">{model.id}</span>
        {model.contextLimit ? (
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {Math.round(model.contextLimit / 1000)}k
          </span>
        ) : null}
        {model.pricing ? <PricingBadge model={model} /> : null}
        {selected ? (
          <HugeiconsIcon
            icon={Tick01Icon}
            size={14}
            strokeWidth={2}
            className="shrink-0 text-foreground"
          />
        ) : null}
      </button>
    </div>
  );
}

function ModelLogo({
  lab,
  providerId,
  size = 14,
}: {
  lab?: string | null;
  providerId?: string | null;
  size?: number;
}) {
  const url = labLogoUrl(lab) ?? providerLogoUrl(providerId);
  if (!url) {
    return (
      <HugeiconsIcon
        icon={PlugIcon}
        size={size}
        strokeWidth={1.5}
        className="shrink-0 text-muted-foreground"
      />
    );
  }
  // Mask single-path SVGs so they inherit currentColor on both themes.
  return (
    <span
      aria-hidden
      className="shrink-0 bg-current opacity-80"
      style={{
        width: size,
        height: size,
        WebkitMaskImage: `url("${url}")`,
        maskImage: `url("${url}")`,
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
        WebkitMaskSize: "contain",
        maskSize: "contain",
      }}
    />
  );
}

function PricingBadge({ model }: { model: EndpointModel }) {
  const p = model.pricing;
  if (!p) return null;
  return (
    <span
      className="shrink-0 tabular-nums text-[11px] text-muted-foreground"
      title={`$${p.input}/M in · $${p.output}/M out`}
    >
      ${formatPrice(p.input)}/${formatPrice(p.output)}
    </span>
  );
}

function formatPrice(v: number): string {
  if (v === 0) return "0";
  if (v >= 100) return v.toFixed(0);
  if (v >= 10) return v.toFixed(1);
  return v.toFixed(2).replace(/\.?0+$/, "");
}

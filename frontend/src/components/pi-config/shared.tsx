import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Eye, EyeOff, FolderOpen, Plus, Sparkles, Trash2 } from "lucide-react";

import { api } from "../../lib/api";
import { t } from "../../lib/i18n";
import type { Provider, ProviderInput, Resource } from "../../mygo";

export const THINKING_LEVELS = ["", "off", "minimal", "low", "medium", "high", "xhigh", "max"];

export const MODELS_TTL = 60_000;

export const API_OPTIONS = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
  "mistral-conversations",
  "bedrock-converse-stream",
  "azure-openai-responses",
  "openai-codex-responses",
  "google-vertex",
];

// Build an empty provider payload for creation.
export function emptyProvider(): ProviderInput {
  return {
    id: "",
    create: true,
    name: "",
    api: "openai-completions",
    baseUrl: "",
    apiKey: "",
    clearKey: false,
    models: [],
  };
}

// Build an editable provider payload from an existing provider.
export function editProvider(provider: Provider): ProviderInput {
  return {
    id: provider.id,
    create: false,
    name: provider.name ?? "",
    api: provider.api ?? "",
    baseUrl: provider.baseUrl ?? "",
    apiKey: "",
    clearKey: false,
    models: provider.models.map((model) => ({ ...model })),
  };
}

export function SourceBadge({ source }: { source: string }) {
  return (
    <span className="rounded bg-surface-3 px-1 py-0.5 text-micro text-subtle">
      {t(source === "agents" ? "agents" : source)}
    </span>
  );
}

export function InactiveBadge() {
  return (
    <Tooltip>
      <TooltipTrigger className="rounded bg-warning/10 px-1 py-0.5 text-micro text-warning">
        {t("not loaded")}
      </TooltipTrigger>
      <TooltipContent>
        {t("This resource does not load. Check its path, or trust the project.")}
      </TooltipContent>
    </Tooltip>
  );
}

export function PathForm({
  value,
  onChange,
  placeholder,
  button,
  busy,
  onAdd,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  button: string;
  busy: boolean;
  onAdd: () => void;
}) {
  return (
    <div className="mt-1.5 flex gap-1.5">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onAdd();
        }}
        placeholder={placeholder}
        className="h-8 min-w-0 flex-1 rounded-md border border-control bg-canvas px-2.5 font-mono text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
        spellCheck={false}
      />
      <Button size="md" disabled={busy || !value.trim()} onClick={onAdd}>
        <Plus size={11} />
        {button}
      </Button>
    </div>
  );
}

export function ResourceList({
  items,
  busy,
  onRemove,
  onToggle,
  empty,
  iconTip,
}: {
  items: Resource[];
  busy: boolean;
  onRemove: (path: string, label: string) => void;
  onToggle?: (item: Resource, enabled: boolean) => void;
  empty: string;
  iconTip?: string;
}) {
  if (items.length === 0) {
    return <p className="text-label text-faint">{empty}</p>;
  }
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li
          key={`${item.source}:${item.path}`}
          className="flex items-start gap-2.5 rounded-lg bg-surface-2/40 px-3.5 py-2.5"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {iconTip ? (
                <Tooltip>
                  <TooltipTrigger
                    aria-label={iconTip}
                    className="flex size-4 shrink-0 items-center justify-center rounded-sm text-faint"
                  >
                    <Sparkles size={11} />
                  </TooltipTrigger>
                  <TooltipContent>{iconTip}</TooltipContent>
                </Tooltip>
              ) : null}
              <span className="text-label font-medium">{item.name}</span>
              <SourceBadge source={item.source} />
              {item.project && item.source !== "project" ? <SourceBadge source="project" /> : null}
              {!item.active ? <InactiveBadge /> : null}
            </div>
            {item.description ? (
              <p className="mt-0.5 line-clamp-2 text-micro leading-5 text-subtle">
                {item.description}
              </p>
            ) : null}
            <p className="mt-0.5 break-all font-mono text-micro text-faint">{item.path}</p>
          </div>
          <div className="flex shrink-0 gap-0.5">
            {onToggle ? (
              <Tooltip>
                <TooltipTrigger
                  disabled={busy}
                  onClick={() => onToggle(item, !item.active)}
                  className="flex size-6 items-center justify-center rounded-md text-faint hover:bg-surface-2 hover:text-fg disabled:opacity-40"
                  aria-label={item.active ? t("Disable") : t("Enable")}
                >
                  {item.active ? <EyeOff size={11} /> : <Eye size={11} />}
                </TooltipTrigger>
                <TooltipContent>{item.active ? t("Disable") : t("Enable")}</TooltipContent>
              </Tooltip>
            ) : null}
            <Tooltip>
              <TooltipTrigger
                onClick={() => void api.reveal(item.path).catch(() => {})}
                className="flex size-6 items-center justify-center rounded-md text-faint hover:bg-surface-2 hover:text-fg"
                aria-label={t("Reveal {path}", { path: item.path })}
              >
                <FolderOpen size={11} />
              </TooltipTrigger>
              <TooltipContent>{t("Reveal")}</TooltipContent>
            </Tooltip>
            {item.source === "configured" && !item.project ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onRemove(item.ref ?? item.path, item.ref ?? item.path)}
                className="flex size-6 items-center justify-center rounded-md text-faint hover:bg-danger/10 hover:text-danger disabled:opacity-40"
                aria-label={t("Remove path")}
              >
                <Trash2 size={11} />
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

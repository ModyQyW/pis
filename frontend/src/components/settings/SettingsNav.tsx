import { Search, X } from "lucide-react";

import { cn } from "../../lib/cn";
import { t as tr } from "../../lib/i18n";
import { SectionLabel } from "../ui/section-label";
import { SETTINGS_CATEGORIES, categoryLabel, type SettingsSection } from "./sections";

/** Left navigation with the settings search field and category groups. */
export function SettingsNav({
  query,
  onQueryChange,
  sections,
  section,
  onSelect,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  sections: SettingsSection[];
  section: string;
  onSelect: (id: string) => void;
}) {
  return (
    <nav className="flex w-56 shrink-0 flex-col border-r border-border">
      <div className="p-3.5">
        <div className="relative h-8">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint"
          />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={tr("Search settings…")}
            aria-label={tr("Search settings…")}
            className="h-8 w-full rounded-md border border-control bg-canvas pl-7 pr-7 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
          />
          {query ? (
            <button
              type="button"
              onClick={() => onQueryChange("")}
              aria-label={tr("Clear search")}
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-faint hover:bg-surface-2 hover:text-fg"
            >
              <X size={11} />
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-2 pb-3">
        {SETTINGS_CATEGORIES.map((category) => {
          const entries = sections.filter((entry) => entry.category === category);
          if (entries.length === 0) return null;
          return (
            <div key={category} className="mb-4">
              <SectionLabel group className="px-2 pb-1.5">
                {categoryLabel(category)}
              </SectionLabel>
              <ul className="space-y-1">
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(entry.id)}
                      aria-pressed={entry.id === section}
                      className={cn(
                        "flex w-full items-center rounded-md px-2.5 py-2 text-left text-label leading-5 transition-colors",
                        entry.id === section
                          ? "bg-surface-2 font-medium text-fg"
                          : "text-subtle hover:bg-surface-2 hover:text-fg",
                      )}
                    >
                      <span className="truncate">{tr(entry.label)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {sections.length === 0 ? (
          <p className="px-2 py-3 text-label leading-5 text-faint">{tr("No settings match")}</p>
        ) : null}
      </div>
    </nav>
  );
}

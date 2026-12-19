import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/field";
import { RefreshCw, Search } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { CatalogItem } from "../mygo";

export function CatalogBrowser({
  kind,
  onChanged,
}: {
  kind: "skills" | "extensions";
  onChanged: () => Promise<unknown> | void;
}) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);

  const search = async () => {
    setBusy(true);
    try {
      const list = await api.piConfigCatalog(query.trim());
      setItems(list);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const install = async (item: CatalogItem) => {
    setInstalling(item.source);
    try {
      await api.piConfigInstallPackage(item.source);
      toast.success(t("Installed {name}", { name: item.name }));
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(null);
    }
  };

  const update = async () => {
    setUpdating(true);
    try {
      await api.piConfigUpdatePackages();
      toast.success(t("Packages updated"));
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-micro font-medium uppercase tracking-label text-faint">
          {kind === "skills" ? t("Browse skill packages") : t("Browse packages")}
        </span>
        <Button
          size="xs"
          variant="outline"
          disabled={busy || updating}
          onClick={() => void update()}
        >
          <RefreshCw size={11} className={updating ? "animate-spin" : ""} />
          {t("Update packages")}
        </Button>
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search
            size={12}
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-faint"
          />
          <TextInput
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search npm for pi packages…")}
            aria-label={t("Search npm for pi packages")}
            className="pl-7 pr-2"
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={busy}>
          {busy ? t("Searching…") : t("Search")}
        </Button>
      </form>
      {items === null ? (
        <p className="mt-2 text-micro leading-5 text-faint">
          {t("Packages install through pi and can bring extensions, skills, and commands.")}
        </p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-label text-faint">{t("No matching packages.")}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((item) => (
            <li
              key={item.name}
              className="flex items-start gap-3 rounded-lg border border-border bg-surface-2/40 px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-label font-medium">{item.name}</span>
                  {item.version ? (
                    <span className="rounded bg-surface-3 px-1 py-0.5 font-mono text-micro text-subtle">
                      {item.version}
                    </span>
                  ) : null}
                </div>
                {item.description ? (
                  <p className="mt-0.5 line-clamp-2 text-micro leading-5 text-subtle">
                    {item.description}
                  </p>
                ) : null}
                {item.homepage || item.repository ? (
                  <a
                    href={item.homepage || item.repository}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      event.preventDefault();
                      void api.openExternal(item.homepage || item.repository || "");
                    }}
                    className="mt-0.5 block truncate text-micro text-faint underline underline-offset-2 hover:text-fg"
                  >
                    {item.homepage || item.repository}
                  </a>
                ) : null}
              </div>
              <Button size="xs" disabled={installing !== null} onClick={() => void install(item)}>
                {installing === item.source ? t("Installing…") : t("Install")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

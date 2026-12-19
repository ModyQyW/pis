import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Settings, UsageDay, UsageToday } from "../mygo";

export function UsageSettings({
  settings,
  onReload,
}: {
  settings: Settings;
  onReload: () => void;
}) {
  const [today, setToday] = useState<UsageToday | null>(null);
  const [history, setHistory] = useState<UsageDay[]>([]);
  const [cap, setCap] = useState(String(settings.spendCap ?? 0));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [usage, days] = await Promise.all([api.todayUsage(), api.usageHistory(30)]);
      setToday(usage);
      setHistory(days);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    const parsed = Number(cap);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000) {
      toast.error(t("The spend cap must be between 0 and 10000."));
      return;
    }
    setBusy(true);
    try {
      await api.setPreferences({ spendCap: parsed });
      onReload();
      toast.success(t("Spend cap saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t("Today")} value={today ? `$${today.cost.toFixed(4)}` : "—"} />
        <Stat label={t("Tokens")} value={today ? today.tokens.toLocaleString() : "—"} />
        <Stat label={t("Runs")} value={today ? String(today.runs) : "—"} />
      </div>
      <div className="flex items-end gap-2">
        <Field
          label={t("Spend cap per run (USD)")}
          hint={t(
            "PiS stops the run when its reported cost reaches this amount. Example: 2.50 stops at $2.50. 0 turns the cap off.",
          )}
          className="w-64"
        >
          <TextInput
            type="number"
            min="0"
            max="10000"
            step="0.01"
            value={cap}
            onChange={(event) => setCap(event.target.value)}
          />
        </Field>
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
          {busy ? <Loader2 size={11} className="animate-spin" /> : null}
          {t("Save cap")}
        </Button>
        <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          {t("Refresh")}
        </Button>
      </div>
      <p className="rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-micro leading-5 text-faint">
        {t(
          "Provider plan limits and reset times are not exposed by pi. PiS records the cost pi reports for each settled run in a local ledger; this page shows today's total.",
        )}
      </p>
      <div>
        <div className="mb-2 text-label font-medium text-fg">{t("Usage history")}</div>
        {history.length === 0 ? (
          <p className="text-label text-faint">{t("No usage recorded yet.")}</p>
        ) : (
          <div className="max-h-56 overflow-auto rounded-lg border border-border">
            <table className="w-full text-left text-label">
              <thead className="sticky top-0 bg-surface-2 text-micro uppercase tracking-label text-faint">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("Date")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("Cost")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("Tokens")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("Runs")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((day) => (
                  <tr key={day.date} className="border-t border-border">
                    <td className="px-3 py-2 font-mono text-micro text-subtle">{day.date}</td>
                    <td className="px-3 py-2 text-right tabular-nums">${day.cost.toFixed(4)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {day.tokens.toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{day.runs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-canvas px-3.5 py-2.5">
      <div className="text-micro uppercase tracking-label text-faint">{label}</div>
      <div className="mt-1 text-title tabular-nums">{value}</div>
    </div>
  );
}

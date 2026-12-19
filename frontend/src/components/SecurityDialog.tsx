import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { Field, TextInput } from "@/components/ui/field";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { ScanResult } from "../mygo";

export function SecurityDialog({
  open,
  onOpenChange,
  workspace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace?: string;
}) {
  const [scope, setScope] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);

  const load = async () => {
    if (!workspace) return;
    try {
      setResult(await api.securityFindings(workspace));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!open) return;
    setScope("");
    setShowDismissed(false);
    void load();
  }, [open, workspace]);

  const scan = async (model = false) => {
    if (!workspace) return;
    setBusy(true);
    try {
      setResult(
        model
          ? await api.securityModelScan(workspace, scope.trim())
          : await api.securityScan(workspace, scope.trim()),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async (id: string) => {
    if (!workspace) return;
    setBusy(true);
    try {
      setResult(await api.securityDismiss(workspace, id));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const exportReport = async (format: string) => {
    if (!workspace) return;
    setBusy(true);
    try {
      const path = await api.securityExport(workspace, format);
      if (path) toast.success(t("Report saved to {path}", { path }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const findings = (result?.findings ?? []).filter(
    (finding) => showDismissed || finding.status !== "dismissed",
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="xl">
          <DialogHeader
            title={t("Security scan")}
            description={t(
              "Local pattern scan for common risky code, secrets, and unsafe sinks. It is not a dependency audit or a full security review.",
            )}
            closeLabel={t("Close security scan")}
          />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
            {!workspace ? (
              <p className="text-label text-faint">{t("Open a project first.")}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[180px] flex-1">
                    <Field
                      label={t("Scope")}
                      hint={t("Relative file or folder. Leave empty for the whole project.")}
                    >
                      <TextInput
                        value={scope}
                        onChange={(event) => setScope(event.target.value)}
                        placeholder="src/"
                        spellCheck={false}
                      />
                    </Field>
                  </div>
                  <Button variant="primary" size="sm" disabled={busy} onClick={() => void scan()}>
                    {t("Scan")}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => void scan(true)}>
                    {t("Model scan")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || !result}
                    onClick={() => void exportReport("json")}
                  >
                    {t("Export JSON")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || !result}
                    onClick={() => void exportReport("sarif")}
                  >
                    {t("Export SARIF")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || !result}
                    onClick={() => void exportReport("markdown")}
                  >
                    {t("Export Markdown")}
                  </Button>
                </div>
                {result ? (
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-micro text-faint">
                    <span>
                      {t("{open} open · {dismissed} dismissed · {files} files checked", {
                        open: result.open,
                        dismissed: result.dismissed,
                        files: result.files,
                      })}
                    </span>
                    {result.truncated ? (
                      <span className="text-warning">
                        {t("Scan stopped at the file or finding limit.")}
                      </span>
                    ) : null}
                    <CheckboxField
                      checked={showDismissed}
                      onCheckedChange={setShowDismissed}
                      className="ml-auto flex items-center gap-1.5 text-micro text-faint"
                      ariaLabel={t("Show dismissed")}
                    >
                      {t("Show dismissed")}
                    </CheckboxField>
                  </div>
                ) : null}
                <div className="mt-3 space-y-1.5">
                  {!result ? (
                    <p className="text-micro text-faint">{t("Run a scan to list findings.")}</p>
                  ) : findings.length === 0 ? (
                    <p className="text-micro text-faint">{t("No findings to show.")}</p>
                  ) : (
                    findings.map((finding) => (
                      <div
                        key={finding.id}
                        className={`rounded-lg border px-3 py-2 ${
                          finding.status === "dismissed"
                            ? "border-border opacity-60"
                            : "border-border bg-canvas"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-micro uppercase ${
                              finding.severity === "high"
                                ? "bg-danger/15 text-danger"
                                : "bg-warning/15 text-warning"
                            }`}
                          >
                            {finding.severity === "high"
                              ? t("High")
                              : finding.severity === "medium"
                                ? t("Medium")
                                : finding.severity === "low"
                                  ? t("Low")
                                  : finding.severity}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-label font-medium text-fg">
                            {finding.title}
                          </span>
                          <span className="font-mono text-micro text-faint">
                            {finding.file}:{finding.line}
                          </span>
                          {finding.status === "open" ? (
                            <Button
                              size="xs"
                              disabled={busy}
                              onClick={() => void dismiss(finding.id)}
                            >
                              {t("Dismiss")}
                            </Button>
                          ) : (
                            <span className="text-micro text-faint">{t("Dismissed")}</span>
                          )}
                        </div>
                        <p className="mt-1 text-micro leading-5 text-subtle">{finding.message}</p>
                        {finding.excerpt ? (
                          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap font-mono text-micro leading-5 text-faint">
                            {finding.excerpt}
                          </pre>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

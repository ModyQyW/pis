import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import {
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogSurface,
} from "@/components/ui/dialog-shell";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { KeyRound, Loader2, LogIn } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";

import "@xterm/xterm/css/xterm.css";

import { api } from "../lib/api";
import { cn } from "../lib/cn";

export function LoginDialog({
  open,
  onOpenChange,
  onDone,
  codeFontSize,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
  codeFontSize: number;
}) {
  const [provider, setProvider] = useState("anthropic");
  const [providerOptions, setProviderOptions] = useState<ComboboxOption[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [apiKey, setApiKey] = useState(false);
  const [authId, setAuthId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [exited, setExited] = useState<{ code: number; error?: string } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const pending = useRef("");
  const authIdRef = useRef<string | null>(null);
  const earlyOutput = useRef(new Map<string, string>());
  const earlyExit = useRef(new Map<string, { code: number; error?: string }>());
  const openRef = useRef(open);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useLayoutEffect(() => {
    openRef.current = open;
    return () => {
      openRef.current = false;
      const activeId = authIdRef.current;
      if (activeId) {
        authIdRef.current = null;
        void api.authCancel(activeId).catch(() => {});
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      authIdRef.current = null;
      setAuthId(null);
      setExited(null);
      pending.current = "";
      earlyOutput.current.clear();
      earlyExit.current.clear();
      term.current?.dispose();
      term.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoadingProviders(true);
    void Promise.allSettled([api.piConfigModels(), api.piConfigInspect("")])
      .then(([models, snapshot]) => {
        if (!alive) return;
        const ids = new Set<string>();
        if (models.status === "fulfilled") {
          for (const model of models.value) ids.add(model.provider);
        }
        if (snapshot.status === "fulfilled") {
          for (const item of snapshot.value.providers) ids.add(item.id);
        }
        const options = [...ids].sort().map((id) => ({ value: id, label: id }));
        setProviderOptions(options);
      })
      .finally(() => {
        if (alive) setLoadingProviders(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const handleExit = useCallback((o: { code: number; error?: string }) => {
    setExited({ code: o.code, error: o.error });
    if (o.code === 0) {
      toast.success(t("Provider connected"));
      onDoneRef.current();
    } else {
      toast.error(o.error || t("Login did not complete"));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const offOut = api.onAuthOutput((o) => {
      if (authIdRef.current === o.id) {
        if (term.current) term.current.write(o.data);
        else pending.current += o.data;
      } else if (!authIdRef.current) {
        earlyOutput.current.set(o.id, (earlyOutput.current.get(o.id) ?? "") + o.data);
      }
    });
    const offExit = api.onAuthExit((o) => {
      if (authIdRef.current === o.id) handleExit(o);
      else if (!authIdRef.current) earlyExit.current.set(o.id, o);
    });
    return () => {
      offOut();
      offExit();
    };
  }, [open, handleExit]);

  useEffect(() => {
    if (!open || !authId || !host.current) return;
    const styles = getComputedStyle(document.documentElement);
    const token = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    const probe = document.createElement("span");
    probe.style.cssText = "position:fixed;display:none;color:var(--brand)";
    document.body.appendChild(probe);
    const cursor = getComputedStyle(probe).color || "#e88a4b";
    probe.remove();
    const t = new Terminal({
      fontFamily: styles.getPropertyValue("--font-mono").trim() || "monospace",
      fontSize: codeFontSize,
      lineHeight: 1.35,
      cursorBlink: true,
      theme: {
        background: token("--term-bg", "#141413"),
        foreground: token("--term-fg", "#edeae3"),
        cursor,
        selectionBackground: token("--term-selection", "#3a2a1d"),
      },
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current);
    f.fit();
    term.current = t;
    fit.current = f;
    if (pending.current) {
      t.write(pending.current);
      pending.current = "";
    }
    const data = t.onData((input) => void api.authWrite(authId, input).catch(() => {}));
    const resize = t.onResize(
      ({ cols, rows }) => void api.authResize(authId, cols, rows).catch(() => {}),
    );
    const ro = new ResizeObserver(() => {
      try {
        f.fit();
      } catch {
        // The host may be hidden while the dialog closes.
      }
    });
    ro.observe(host.current);
    t.focus();
    return () => {
      ro.disconnect();
      data.dispose();
      resize.dispose();
      t.dispose();
      term.current = null;
      fit.current = null;
    };
  }, [open, authId, codeFontSize]);

  const selectedProvider = useMemo(
    () =>
      providerOptions.find((option) => option.value === provider) ??
      (provider ? { value: provider, label: provider } : null),
    [providerOptions, provider],
  );

  const start = async () => {
    if (!provider.trim()) return;
    setStarting(true);
    try {
      const info = await api.startAuth(provider.trim(), apiKey);
      if (!openRef.current) {
        await api.authCancel(info.id).catch(() => {});
        return;
      }
      authIdRef.current = info.id;
      setAuthId(info.id);
      const output = earlyOutput.current.get(info.id);
      earlyOutput.current.clear();
      if (output) {
        if (term.current) term.current.write(output);
        else pending.current += output;
      }
      const early = earlyExit.current.get(info.id);
      earlyExit.current.clear();
      if (early) handleExit(early);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  const cancel = async () => {
    authIdRef.current = null;
    if (authId) await api.authCancel(authId).catch(() => {});
    onOpenChange(false);
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => (o ? onOpenChange(o) : void cancel())}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="lg">
          <DialogHeader
            title={t("Connect a provider")}
            description={t("Runs pi's own login. PiS does not store or log credentials.")}
            closeLabel={t("Close login")}
          />

          {!authId ? (
            <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
              <label className="text-label font-medium text-subtle">{t("Provider")}</label>
              <Combobox
                value={selectedProvider}
                options={providerOptions}
                onValueChange={(option) => setProvider(option.value)}
                ariaLabel={t("Provider")}
                placeholder={loadingProviders ? t("Loading providers…") : t("Choose a provider")}
                emptyLabel={t("No providers found.")}
                className="mt-1.5"
              />
              {loadingProviders ? (
                <p className="mt-1 text-micro text-faint">{t("Loading providers…")}</p>
              ) : null}
              <div className="mt-3 flex gap-1.5">
                <Method active={!apiKey} onClick={() => setApiKey(false)}>
                  <LogIn size={12} />
                  {t("Account sign-in")}
                </Method>
                <Method active={apiKey} onClick={() => setApiKey(true)}>
                  <KeyRound size={12} />
                  {t("API key")}
                </Method>
              </div>
              <p className="mt-3 text-micro leading-5 text-faint">
                {t(
                  "Account sign-in opens the provider's browser flow. API key mode asks for the key in the terminal. The provider list comes from pi.",
                )}
              </p>
              <div className="mt-4 flex items-center justify-end gap-2">
                <a
                  href="https://pi.dev/docs/latest/providers"
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    void api.openExternal("https://pi.dev/docs/latest/providers");
                  }}
                  className="mr-auto self-center text-micro text-subtle underline underline-offset-2 hover:text-fg"
                >
                  {t("Provider docs")}
                </a>
                <Button
                  variant="primary"
                  size="md"
                  disabled={starting || !provider.trim()}
                  onClick={() => void start()}
                >
                  {starting ? <Loader2 size={12} className="animate-spin" /> : <LogIn size={12} />}
                  {t("Start sign-in")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div
                ref={host}
                className="h-[380px] min-h-[240px] overflow-hidden bg-[var(--term-bg)] p-2"
              />
              <DialogFooter className="justify-between">
                <span className="min-w-0 text-micro text-faint">
                  {exited
                    ? exited.code === 0
                      ? t("Finished. You can close this window.")
                      : t("The login did not complete.")
                    : t("Credential surface · output is not logged")}
                </span>
                <Button variant="outline" size="md" onClick={() => void cancel()}>
                  {exited ? t("Close") : t("Cancel")}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Method({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-label transition-colors",
        active
          ? "border-brand/40 bg-brand-soft text-brand-ink"
          : "border-border text-subtle hover:bg-surface-2 hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}

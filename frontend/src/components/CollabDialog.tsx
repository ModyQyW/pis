import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Recording, ReplayEntry, Share } from "../mygo";

export function CollabDialog({
  open,
  onOpenChange,
  sessionId,
  sessionTitle,
  workspace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId?: string;
  sessionTitle?: string;
  workspace?: string;
}) {
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [shares, setShares] = useState<Share[]>([]);
  const [replay, setReplay] = useState<{ id: string; entries: ReplayEntry[] } | null>(null);
  const [network, setNetwork] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [nextRecordings, nextShares] = await Promise.all([
        api.collabRecordings(),
        api.collabShares(),
      ]);
      setRecordings(nextRecordings);
      setShares(nextShares);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!open) return;
    setReplay(null);
    void load();
    const timer = setInterval(() => {
      void api
        .collabShares()
        .then(setShares)
        .catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [open]);

  const activeShare = sessionId ? shares.find((share) => share.sessionId === sessionId) : undefined;
  const activeRecording = sessionId
    ? recordings.find((rec) => rec.sessionId === sessionId && !rec.endedAt)
    : undefined;

  const startRecording = async () => {
    if (!sessionId) return;
    setBusy(true);
    try {
      await api.collabStartRecording(sessionId, sessionTitle ?? "", workspace ?? "");
      await load();
      toast.success(t("Recording started"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const stopRecording = async () => {
    if (!sessionId) return;
    setBusy(true);
    try {
      await api.collabStopRecording(sessionId);
      toast.success(t("Recording saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      await load();
      setBusy(false);
    }
  };

  const startShare = async () => {
    if (!sessionId) return;
    setBusy(true);
    try {
      await api.collabStartShare(sessionId, sessionTitle ?? "", workspace ?? "", network);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const stopShare = async () => {
    if (!sessionId) return;
    setBusy(true);
    try {
      await api.collabStopShare(sessionId);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const openReplay = async (recording: Recording) => {
    try {
      const entries = await api.collabReplay(recording.id);
      setReplay({ id: recording.id, entries });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const copyURL = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("Link copied"));
    } catch {
      toast.error(t("Could not access the clipboard"));
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="lg">
          <DialogHeader
            title={t("Live collaboration")}
            description={t(
              "Record a live session and replay it, or share a token-protected read-only viewer link.",
            )}
            closeLabel={t("Close collaboration dialog")}
          />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
            <section>
              <h3 className="text-label font-medium text-fg">{t("Current session")}</h3>
              {!sessionId ? (
                <p className="mt-1 text-micro text-faint">
                  {t("Open a live session to record or share it.")}
                </p>
              ) : (
                <div className="mt-2 space-y-2 rounded-lg border border-border bg-canvas p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {activeRecording ? (
                      <Button size="sm" disabled={busy} onClick={() => void stopRecording()}>
                        {t("Stop recording")}
                      </Button>
                    ) : (
                      <Button size="sm" disabled={busy} onClick={() => void startRecording()}>
                        {t("Record session")}
                      </Button>
                    )}
                    {activeShare ? (
                      <Button size="sm" disabled={busy} onClick={() => void stopShare()}>
                        {t("Stop sharing")}
                      </Button>
                    ) : (
                      <Button size="sm" disabled={busy} onClick={() => void startShare()}>
                        {t("Share live session")}
                      </Button>
                    )}
                    <CheckboxField
                      checked={network}
                      onCheckedChange={setNetwork}
                      disabled={busy || Boolean(activeShare)}
                      ariaLabel={t("Share on local network")}
                    >
                      {t("Share on local network")}
                    </CheckboxField>
                  </div>
                  {activeShare ? (
                    <div className="flex items-center gap-2 rounded-md bg-brand-soft/30 px-2.5 py-2">
                      <span className="min-w-0 flex-1 truncate font-mono text-micro text-subtle">
                        {activeShare.url}
                      </span>
                      <Button size="xs" onClick={() => void copyURL(activeShare.url)}>
                        {t("Copy link")}
                      </Button>
                      <Button size="xs" onClick={() => void api.openExternal(activeShare.url)}>
                        {t("Open")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </section>

            <section className="mt-4">
              <h3 className="text-label font-medium text-fg">{t("Recordings")}</h3>
              {recordings.length === 0 ? (
                <p className="mt-1 text-micro text-faint">{t("No recordings yet.")}</p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {recordings.map((rec) => (
                    <li
                      key={rec.id}
                      className="flex items-center gap-2 rounded-md border border-border px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-label text-fg">
                          {rec.title || rec.id} · {rec.events} {t("events")}
                        </p>
                        <p className="mt-0.5 truncate text-micro text-faint">
                          {new Date(rec.startedAt).toLocaleString()}
                          {rec.endedAt ? "" : ` · ${t("recording")}`}
                        </p>
                        {rec.error ? (
                          <p className="mt-0.5 truncate text-micro text-danger">{rec.error}</p>
                        ) : null}
                      </div>
                      <Button size="xs" onClick={() => void openReplay(rec)}>
                        {t("Replay")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {replay ? (
              <section className="mt-4 border-t border-border pt-3">
                <h3 className="text-label font-medium text-fg">{t("Replay")}</h3>
                <div className="mt-2 max-h-[260px] space-y-1.5 overflow-y-auto scroll-thin">
                  {replay.entries.length === 0 ? (
                    <p className="text-micro text-faint">
                      {t("This recording has no readable entries.")}
                    </p>
                  ) : (
                    replay.entries.map((entry, index) => (
                      <div
                        key={`${replay.id}-${index}`}
                        className="rounded-md border border-border bg-canvas px-2.5 py-2"
                      >
                        <div className="text-micro text-faint">
                          {entry.role ?? entry.kind}
                          {entry.tool ? ` · ${entry.tool}` : ""}
                        </div>
                        <pre className="mt-0.5 whitespace-pre-wrap font-sans text-label leading-5 text-subtle">
                          {entry.error || entry.text}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              </section>
            ) : null}
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

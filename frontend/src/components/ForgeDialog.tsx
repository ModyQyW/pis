import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Field, TextInput, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import {
  CircleAlert,
  CircleCheck,
  ExternalLink,
  GitPullRequest,
  Loader2,
  RefreshCw,
  ScanSearch,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import { startReview } from "../lib/review-run";
import { toast } from "../lib/toast";
import type { Check, Item, Tool } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";

export function ForgeDialog({
  open,
  onOpenChange,
  workspace,
  sessionId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
  sessionId: string | null;
}) {
  const [tools, setTools] = useState<Tool[]>([]);
  const [tool, setTool] = useState("gh");
  const [kind, setKind] = useState("pr");
  const [state, setState] = useState("open");
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState<Item | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  const [listScope, setListScope] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<Item | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [base, setBase] = useState("main");
  const [draft, setDraft] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");

  const available = useMemo(() => tools.filter((entry) => entry.authenticated), [tools]);
  const scope = `${workspace}\u0000${tool}\u0000${kind}\u0000${state}`;
  const scopeMatches = listScope === scope;
  const toolAvailable = available.some((entry) => entry.name === tool);
  const visibleItems = scopeMatches ? items : [];

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .forgeDetect(workspace)
      .then((found) => {
        if (!alive) return;
        setTools(found);
        const first = found.find((entry) => entry.authenticated);
        if (first) setTool(first.name);
        if (!first)
          setError(t("Install and sign in to the GitHub CLI (gh) or GitLab CLI (glab) first."));
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [open, workspace]);

  useEffect(() => {
    if (!open) return;
    setItems([]);
    setActive(null);
    setChecks([]);
    setEditing(false);
    if (!available.some((entry) => entry.name === tool)) {
      setListScope("");
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .forgeList(workspace, tool, kind, state, 30)
      .then((list) => {
        if (!alive) return;
        setItems(list);
        setActive(list[0] ?? null);
        setListScope(scope);
      })
      .catch((err) => {
        if (alive) {
          setItems([]);
          setActive(null);
          setListScope(scope);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [open, workspace, tool, kind, state, available, scope]);

  useEffect(() => {
    setEditing(false);
    setEditTitle(active?.title ?? "");
    setEditBody(active?.body ?? "");
    if (!active || active.kind !== "pr") {
      setChecks([]);
      return;
    }
    let alive = true;
    api
      .forgeChecks(workspace, tool, active.number)
      .then((list) => alive && setChecks(list))
      .catch(() => alive && setChecks([]));
    return () => {
      alive = false;
    };
  }, [active, workspace, tool]);

  const refresh = async () => {
    const list = await api.forgeList(workspace, tool, kind, state, 30);
    setItems(list);
    setActive((current) => list.find((item) => item.number === current?.number) ?? list[0] ?? null);
  };

  const create = async () => {
    if (!title.trim()) {
      toast.error(t("A title is required."));
      return;
    }
    setBusy("create");
    try {
      const item = await api.forgeCreate(workspace, tool, {
        title: title.trim(),
        body,
        base: base.trim() || undefined,
        draft,
      });
      toast.success(t("Created #{number}", { number: item.number }));
      setCreating(false);
      setTitle("");
      setBody("");
      setDraft(false);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const review = async () => {
    if (!active) return;
    if (!sessionId) {
      toast.error(t("Open a chat before starting a review."));
      return;
    }
    setBusy("review");
    try {
      const diff = await api.forgeDiff(workspace, tool, active.number);
      if (!diff.trim()) {
        toast.error(t("There is no diff to review."));
        return;
      }
      await startReview(sessionId, `${kind === "pr" ? "PR" : "Issue"} #${active.number}`, diff);
      toast.success(t("Review started"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    if (!active) return;
    if (!editTitle.trim()) {
      toast.error(t("A title is required."));
      return;
    }
    setBusy("edit");
    try {
      await api.forgeUpdate(workspace, tool, active.number, editTitle.trim(), editBody);
      setEditing(false);
      await refresh();
      toast.success(t("Saved #{number}", { number: active.number }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const checkTone = (value: string) => {
    const stateName = value.toUpperCase();
    if (["SUCCESS", "PASSED", "SUCCESSFUL"].includes(stateName)) return "text-success";
    if (["FAILURE", "FAILED", "ERROR", "CANCELLED"].includes(stateName)) return "text-danger";
    if (["IN_PROGRESS", "QUEUED", "PENDING", "WAITING"].includes(stateName)) return "text-warning";
    return "text-faint";
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <DialogOverlay />
          <DialogSurface width="xl">
            <DialogHeader
              title={t("Pull requests and issues")}
              description={t("Read and act through your signed-in gh or glab CLI.")}
              icon={<GitPullRequest size={14} />}
              closeLabel={t("Close source control")}
              actions={
                <Button
                  variant="outline"
                  size="xs"
                  disabled={loading || !scopeMatches || !toolAvailable}
                  onClick={() => void refresh().catch((err) => toast.error(String(err)))}
                >
                  <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
                  {t("Refresh")}
                </Button>
              }
            />
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/70 px-4 py-2">
              <Select
                ariaLabel={t("CLI")}
                value={tool}
                onValueChange={setTool}
                className="w-28"
                options={
                  available.length
                    ? available.map((entry) => ({
                        value: entry.name,
                        label: entry.version ? `${entry.name} · ${entry.version}` : entry.name,
                      }))
                    : [{ value: "gh", label: "gh" }]
                }
                disabled={available.length === 0}
              />
              <Select
                ariaLabel={t("Kind")}
                value={kind}
                onValueChange={(next) => {
                  setKind(next);
                  setCreating(false);
                }}
                className="w-28"
                options={[
                  { value: "pr", label: t("Pull requests") },
                  { value: "issue", label: t("Issues") },
                ]}
              />
              <Select
                ariaLabel={t("State")}
                value={state}
                onValueChange={setState}
                className="w-28"
                options={[
                  { value: "open", label: t("Open") },
                  { value: "closed", label: t("Closed") },
                  { value: "all", label: t("All") },
                ]}
              />
              <Button
                variant="primary"
                size="sm"
                className="ml-auto"
                disabled={available.length === 0}
                onClick={() => setCreating((value) => !value)}
              >
                <GitPullRequest size={12} />
                {t("New pull request")}
              </Button>
            </div>

            {creating ? (
              <div className="shrink-0 space-y-2 border-b border-border/70 bg-surface-2/30 px-4 py-3">
                <div className="flex gap-2">
                  <Field label={t("Title")} className="flex-1">
                    <TextInput
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      placeholder={t("What changes?")}
                      autoFocus
                    />
                  </Field>
                  <Field label={t("Base branch")} className="w-40">
                    <TextInput
                      value={base}
                      onChange={(event) => setBase(event.target.value)}
                      spellCheck={false}
                    />
                  </Field>
                </div>
                <Field label={t("Description")}>
                  <Textarea
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    rows={3}
                    placeholder={t("Why this change?")}
                  />
                </Field>
                <div className="flex items-center gap-3">
                  <CheckboxField checked={draft} onCheckedChange={setDraft} ariaLabel={t("Draft")}>
                    {t("Draft")}
                  </CheckboxField>
                  <Button
                    variant="primary"
                    size="sm"
                    className="ml-auto"
                    disabled={busy !== null}
                    onClick={() => void create()}
                  >
                    {busy === "create" ? <Loader2 size={11} className="animate-spin" /> : null}
                    {t("Create")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setCreating(false)}>
                    {t("Cancel")}
                  </Button>
                </div>
              </div>
            ) : null}

            {error && visibleItems.length === 0 ? (
              <div className="px-4 py-10 text-center text-label leading-5 text-faint">
                <CircleAlert size={16} className="mx-auto mb-2 text-warning" />
                {error}
              </div>
            ) : (
              <div className="flex min-h-0 flex-1">
                <div className="w-64 shrink-0 overflow-y-auto scroll-thin border-r border-border/70">
                  {loading && visibleItems.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-micro text-faint">
                      <Loader2 size={12} className="animate-spin" />
                      {t("Loading…")}
                    </div>
                  ) : visibleItems.length === 0 ? (
                    <div className="px-3 py-10 text-center text-micro text-faint">
                      {t("Nothing here.")}
                    </div>
                  ) : (
                    visibleItems.map((item) => (
                      <button
                        key={`${item.kind}-${item.number}`}
                        type="button"
                        onClick={() => setActive(item)}
                        className={cn(
                          "block w-full border-b border-border/50 px-3.5 py-2.5 text-left transition-colors",
                          active?.number === item.number
                            ? "bg-brand-soft/50"
                            : "hover:bg-surface-2",
                        )}
                      >
                        <span className="flex items-center gap-1.5 text-micro text-faint">
                          #{item.number}
                          <span
                            className={cn(
                              "rounded px-1",
                              item.state.toUpperCase() === "OPEN"
                                ? "bg-success/10 text-success"
                                : "bg-surface-3 text-subtle",
                            )}
                          >
                            {item.state.toLowerCase()}
                          </span>
                        </span>
                        <span className="mt-1 line-clamp-2 block text-label leading-5 text-fg">
                          {item.title}
                        </span>
                      </button>
                    ))
                  )}
                </div>
                <div className="min-w-0 flex-1 overflow-y-auto scroll-thin px-4 py-3">
                  {active && scopeMatches && toolAvailable ? (
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="min-w-0 flex-1 text-body-lg font-semibold">
                            {active.title}
                          </h3>
                          {active.url ? (
                            <Button
                              variant="outline"
                              size="xs"
                              onClick={() => void api.openExternal(active.url!)}
                            >
                              <ExternalLink size={11} />
                              {t("Open")}
                            </Button>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-micro text-faint">
                          <span>#{active.number}</span>
                          {active.author ? <span>{active.author}</span> : null}
                          {active.branch ? (
                            <span className="font-mono">
                              {active.branch}
                              {active.base ? ` → ${active.base}` : ""}
                            </span>
                          ) : null}
                          {active.draft ? (
                            <span className="rounded bg-warning/10 px-1 text-warning">
                              {t("Draft")}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {active.kind === "pr" ? (
                          <>
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={busy !== null || loading || !scopeMatches || !toolAvailable}
                              onClick={() => setCheckout(active)}
                            >
                              {t("Check out")}
                            </Button>
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={busy !== null || loading || !scopeMatches || !toolAvailable}
                              onClick={() => setEditing(true)}
                            >
                              {t("Edit")}
                            </Button>
                            <Button
                              variant="primary"
                              size="xs"
                              disabled={
                                busy !== null ||
                                loading ||
                                !scopeMatches ||
                                !toolAvailable ||
                                !sessionId
                              }
                              onClick={() => void review()}
                            >
                              {busy === "review" ? (
                                <Loader2 size={11} className="animate-spin" />
                              ) : (
                                <ScanSearch size={11} />
                              )}
                              {t("Review diff")}
                            </Button>
                          </>
                        ) : null}
                      </div>
                      {editing ? (
                        <div className="space-y-3 rounded-lg border border-border bg-canvas px-3.5 py-3">
                          <Field label={t("Title")}>
                            <TextInput
                              value={editTitle}
                              onChange={(event) => setEditTitle(event.target.value)}
                            />
                          </Field>
                          <Field label={t("Body")}>
                            <Textarea
                              value={editBody}
                              onChange={(event) => setEditBody(event.target.value)}
                            />
                          </Field>
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={busy !== null}
                              onClick={() => setEditing(false)}
                            >
                              {t("Cancel")}
                            </Button>
                            <Button
                              variant="primary"
                              size="xs"
                              disabled={busy !== null}
                              onClick={() => void saveEdit()}
                            >
                              {busy === "edit" ? (
                                <Loader2 size={11} className="animate-spin" />
                              ) : null}
                              {t("Save")}
                            </Button>
                          </div>
                        </div>
                      ) : active.body ? (
                        <p className="whitespace-pre-wrap rounded-lg border border-border bg-canvas px-3.5 py-3 text-label leading-5 text-subtle">
                          {active.body}
                        </p>
                      ) : null}
                      {active.kind === "pr" && checks.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="text-micro font-medium uppercase tracking-label text-faint">
                            {t("Checks")}
                          </div>
                          {checks.map((check) => (
                            <div
                              key={`${check.name}-${check.link ?? ""}`}
                              className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2 text-micro leading-5"
                            >
                              {checkTone(check.state) === "text-success" ? (
                                <CircleCheck size={11} className="text-success" />
                              ) : (
                                <CircleAlert size={11} className={checkTone(check.state)} />
                              )}
                              <span className="min-w-0 flex-1 truncate">{check.name}</span>
                              <span className={cn("uppercase", checkTone(check.state))}>
                                {check.state}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="py-16 text-center text-label text-faint">
                      {t("Select an item to read it.")}
                    </div>
                  )}
                </div>
              </div>
            )}
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
      <ConfirmDialog
        open={Boolean(checkout)}
        onOpenChange={(next) => !next && setCheckout(null)}
        title={t("Check out #{number}?", { number: checkout?.number ?? 0 })}
        message={t(
          "This switches the workspace to the pull request branch. Uncommitted changes may block the checkout.",
        )}
        confirmLabel={t("Check out")}
        busy={busy !== null}
        onConfirm={async () => {
          if (!checkout) return;
          setBusy("checkout");
          try {
            await api.forgeCheckout(workspace, tool, checkout.number);
            toast.success(t("Checked out #{number}", { number: checkout.number }));
            setCheckout(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(null);
          }
        }}
      />
    </>
  );
}

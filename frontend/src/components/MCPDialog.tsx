import { Loader2, LogIn, Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";

import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { Checkbox, CheckboxField } from "@/components/ui/checkbox";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Field, TextInput } from "@/components/ui/field";
import { SectionLabel } from "@/components/ui/section-label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Server as MCPServer } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";

export function MCPDialog({
  open,
  onOpenChange,
  workspace,
  sessionId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace?: string;
  sessionId?: string;
}) {
  const [servers, setServers] = useState<MCPServer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [local, setLocal] = useState(false);
  const [remove, setRemove] = useState<MCPServer | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [output, setOutput] = useState<string | null>(null);
  const nameId = useId();
  const descriptionId = useId();
  const commandId = useId();
  const argsId = useId();
  const urlId = useId();

  const load = async () => {
    const root = workspace ?? "";
    setServers([]);
    setRemove(null);
    setOutput(null);
    setLoading(true);
    setError(null);
    try {
      setServers(await api.mcpList(root));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      if (!workspace) setLocal(false);
      void load();
    }
    // load is intentionally tied to open/workspace; it is a local read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspace]);

  const testServers = async () => {
    setBusy("test");
    try {
      setOutput(await api.mcpTest(workspace ?? ""));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const reloadSession = async () => {
    if (!sessionId) return;
    setBusy("reload");
    try {
      await api.mcpReload(sessionId);
      toast.success(t("MCP servers reloaded"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const signIn = async (server: MCPServer) => {
    setBusy(`login:${server.name}`);
    try {
      setOutput(await api.mcpLogin(workspace ?? "", server.name, server.source === "project"));
      toast.success(t("Sign-in finished"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const add = async () => {
    if (!name.trim()) return;
    try {
      await api.mcpAdd(workspace ?? "", {
        name: name.trim(),
        command: command.trim(),
        args: args.trim() ? args.trim().split(/\s+/) : [],
        url: url.trim(),
        description: description.trim(),
        local: workspace ? local : false,
      });
      setName("");
      setCommand("");
      setArgs("");
      setUrl("");
      setDescription("");
      await load();
      toast.success(t("MCP server added"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <DialogOverlay />
          <DialogSurface width="lg">
            <DialogHeader
              icon={<Server size={15} />}
              title={t("MCP servers")}
              description={t("Edit pi's mcp.json. pi connects enabled servers at session start.")}
              closeLabel={t("Close MCP servers")}
              actions={
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void testServers()}
                  >
                    {busy === "test" ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <RefreshCw size={11} />
                    )}
                    {t("Test")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null || !sessionId}
                    onClick={() => void reloadSession()}
                  >
                    {busy === "reload" ? <Loader2 size={11} className="animate-spin" /> : null}
                    {t("Reload session")}
                  </Button>
                </>
              }
            />

            <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-6 py-5">
              <div className="flex items-center justify-between">
                <SectionLabel>{t("Configured")}</SectionLabel>
                <Button variant="quiet" size="xs" disabled={loading} onClick={() => void load()}>
                  <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
                  {t("Refresh")}
                </Button>
              </div>
              {loading && servers.length === 0 ? (
                <div className="flex items-center gap-2 py-8 text-label text-faint">
                  <Loader2 size={13} className="animate-spin" />
                  {t("Reading mcp.json…")}
                </div>
              ) : error ? (
                <p className="py-4 text-label leading-5 text-danger">{error}</p>
              ) : servers.length === 0 ? (
                <p className="py-4 text-label text-faint">{t("No MCP servers configured.")}</p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {servers.map((server) => (
                    <li
                      key={`${server.source}:${server.name}`}
                      className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2/40 px-3.5 py-2.5"
                    >
                      <Checkbox
                        checked={server.enabled}
                        onCheckedChange={(checked) =>
                          void api
                            .mcpSetEnabled(
                              workspace ?? "",
                              server.name,
                              checked,
                              server.source === "project",
                            )
                            .then(load)
                            .catch((err) =>
                              toast.error(err instanceof Error ? err.message : String(err)),
                            )
                        }
                        className="mt-0.5"
                        ariaLabel={t("Enable {name}", { name: server.name })}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-label font-medium">{server.name}</span>
                          <span className="rounded bg-surface-3 px-1 py-0.5 text-micro text-subtle">
                            {server.source}
                          </span>
                          <span className="text-micro uppercase tracking-label text-faint">
                            {server.kind}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-micro text-faint">
                          {server.url || [server.command, ...(server.args ?? [])].join(" ")}
                        </p>
                        {server.description ? (
                          <p className="mt-0.5 text-micro text-subtle">{server.description}</p>
                        ) : null}
                      </div>
                      {server.kind === "http" || server.url ? (
                        <Tooltip>
                          <TooltipTrigger
                            disabled={busy !== null}
                            onClick={() => void signIn(server)}
                            className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-control px-2 text-micro text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-40"
                            aria-label={t("Sign in to {name}", { name: server.name })}
                          >
                            {busy === `login:${server.name}` ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : (
                              <LogIn size={11} />
                            )}
                            {t("Sign in")}
                          </TooltipTrigger>
                          <TooltipContent>{t("Run pi mcp login for this server")}</TooltipContent>
                        </Tooltip>
                      ) : null}
                      <Tooltip>
                        <TooltipTrigger
                          onClick={() => setRemove(server)}
                          className="flex size-7 shrink-0 items-center justify-center rounded-md text-faint hover:bg-danger/10 hover:text-danger"
                          aria-label={t("Remove {name}", { name: server.name })}
                        >
                          <Trash2 size={12} />
                        </TooltipTrigger>
                        <TooltipContent>{t("Remove")}</TooltipContent>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              )}

              {output ? (
                <div className="mt-3 rounded-lg border border-border bg-canvas px-2.5 py-2">
                  <div className="mb-1 flex items-center justify-between text-micro text-faint">
                    <span>{t("Server status")}</span>
                    <Button variant="quiet" size="xs" onClick={() => setOutput(null)}>
                      {t("Close")}
                    </Button>
                  </div>
                  <pre className="max-h-40 overflow-auto scroll-thin whitespace-pre-wrap font-mono text-micro leading-5 text-subtle">
                    {output}
                  </pre>
                </div>
              ) : null}

              <SectionLabel className="mt-5">{t("Add a server")}</SectionLabel>
              <div className="mt-2.5 grid grid-cols-2 gap-3">
                <Field label={t("Name")} htmlFor={nameId}>
                  <TextInput
                    id={nameId}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t("server name")}
                  />
                </Field>
                <Field label={t("Description")} htmlFor={descriptionId}>
                  <TextInput
                    id={descriptionId}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={t("description (optional)")}
                  />
                </Field>
                <Field label={t("Command")} htmlFor={commandId}>
                  <TextInput
                    id={commandId}
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder={t("command (stdio)")}
                    className="font-mono"
                  />
                </Field>
                <Field label={t("Arguments")} htmlFor={argsId}>
                  <TextInput
                    id={argsId}
                    value={args}
                    onChange={(e) => setArgs(e.target.value)}
                    placeholder={t("arguments")}
                    className="font-mono"
                  />
                </Field>
                <Field label={t("URL")} htmlFor={urlId} className="col-span-2">
                  <TextInput
                    id={urlId}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder={t("or URL (http)")}
                    className="font-mono"
                  />
                </Field>
              </div>
              <div className="mt-2 flex items-center gap-3">
                {workspace ? (
                  <CheckboxField
                    checked={local}
                    onCheckedChange={setLocal}
                    className="flex items-center gap-1.5 text-micro text-subtle"
                    ariaLabel={t("Project-local (.pi/mcp.json)")}
                  >
                    {t("Project-local (.pi/mcp.json)")}
                  </CheckboxField>
                ) : null}
                <Button
                  variant="primary"
                  size="sm"
                  className="ml-auto"
                  disabled={!name.trim() || (!command.trim() && !url.trim())}
                  onClick={() => void add()}
                >
                  <Plus size={11} />
                  {t("Add server")}
                </Button>
              </div>
              <p className={cn("mt-2 text-micro leading-5 text-faint")}>
                {t(
                  "Environment variables, headers, OAuth, and tool exposure can be edited in mcp.json. Reload the session or run /mcp in pi after changes.",
                )}
              </p>
              <a
                href="https://pi.dev/docs/latest/mcp"
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  event.preventDefault();
                  void api.openExternal("https://pi.dev/docs/latest/mcp");
                }}
                className="mt-1 inline-block text-micro text-subtle underline underline-offset-2 hover:text-fg"
              >
                {t("MCP documentation")}
              </a>
            </div>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
      <ConfirmDialog
        open={Boolean(remove)}
        onOpenChange={(next) => !next && setRemove(null)}
        title={t("Remove {name}?", { name: remove?.name ?? "MCP server" })}
        message={t(
          "This deletes the entry from mcp.json. It does not uninstall the server package.",
        )}
        confirmLabel={t("Remove")}
        danger
        onConfirm={async () => {
          if (!remove) return;
          try {
            await api.mcpRemove(workspace ?? "", remove.name, remove.source === "project");
            setRemove(null);
            await load();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        }}
      />
    </>
  );
}

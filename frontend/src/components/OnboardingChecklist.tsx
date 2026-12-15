import { Check, CircleAlert, LogIn, X } from "lucide-react";
import { Button } from "./ui/button";
import { t } from "../lib/i18n";
import type { AuthStatus } from "../mygo";

export function OnboardingChecklist({
  workspace,
  auth,
  checking,
  onOpenProject,
  onConnect,
  onDismiss,
}: {
  workspace?: string;
  auth: AuthStatus | null;
  checking: boolean;
  onOpenProject: () => void;
  onConnect: () => void;
  onDismiss: () => void;
}) {
  const projectDone = Boolean(workspace);
  const authDone = Boolean(auth?.ready);
  return (
    <div className="mx-auto mb-3 w-full max-w-chat px-5">
      <div className="rounded-xl border border-brand/25 bg-surface p-3.5 shadow-soft">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-label font-semibold text-fg">{t("Finish setup")}</h2>
            <p className="mt-0.5 text-micro leading-4 text-faint">
              {t("Two quick steps before your first chat.")}
            </p>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t("Dismiss setup checklist")}
            className="flex size-6 shrink-0 items-center justify-center rounded text-faint hover:bg-surface-2 hover:text-fg"
          >
            <X size={13} />
          </button>
        </div>
        <ol className="mt-2.5 space-y-1.5">
          <li className="flex items-center gap-2 text-label">
            <span
              className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${
                projectDone
                  ? "border-success/40 bg-success/15 text-success"
                  : "border-border text-faint"
              }`}
            >
              {projectDone ? <Check size={11} /> : "1"}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {projectDone ? t("Project open") : t("Open a project")}
              {workspace ? (
                <span className="ml-1 truncate text-micro text-faint">· {workspace}</span>
              ) : null}
            </span>
            {!projectDone ? (
              <Button size="xs" onClick={onOpenProject}>
                {t("Open project")}
              </Button>
            ) : null}
          </li>
          <li className="flex items-start gap-2 text-label">
            <span
              className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${
                authDone
                  ? "border-success/40 bg-success/15 text-success"
                  : "border-border text-faint"
              }`}
            >
              {authDone ? <Check size={11} /> : "2"}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  {authDone
                    ? t("Signed in to pi{provider}", {
                        provider: auth?.provider ? ` · ${auth.provider}` : "",
                      })
                    : t("Sign in to pi once")}
                </span>
                {!authDone ? (
                  <Button size="xs" variant="primary" disabled={checking} onClick={onConnect}>
                    <LogIn size={11} />
                    {t("Connect provider")}
                  </Button>
                ) : null}
              </div>
              {!authDone && auth?.error && !checking ? (
                <p className="mt-1 flex items-start gap-1.5 text-micro leading-4 text-warning">
                  <CircleAlert size={11} className="mt-px shrink-0" />
                  <span>{auth.error}</span>
                </p>
              ) : null}
              {!authDone ? (
                <p className="mt-1 text-micro leading-4 text-faint">
                  {t("PiS runs pi's own login. Credentials stay in pi and PiS never reads them.")}
                </p>
              ) : null}
            </div>
          </li>
        </ol>
      </div>
    </div>
  );
}

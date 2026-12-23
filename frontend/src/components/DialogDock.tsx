import { ArrowRight, CircleAlert, HelpCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { t } from "../lib/i18n";
import { formatCombo } from "../lib/keybindings";
import type { ExtensionDialog, ExtensionUIResponse } from "../lib/pi-types";

export function DialogDock({
  dialog,
  pending,
  onRespond,
  onTimeout,
}: {
  dialog: ExtensionDialog;
  pending: number;
  onRespond: (response: Omit<ExtensionUIResponse, "id">) => void | Promise<void>;
  onTimeout?: () => void;
}) {
  const [text, setText] = useState(dialog.prefill ?? "");
  const [responding, setResponding] = useState(false);
  const respondingRef = useRef(false);
  useEffect(() => {
    respondingRef.current = false;
    setResponding(false);
  }, [dialog.id]);
  const respond = (response: Omit<ExtensionUIResponse, "id">) => {
    if (respondingRef.current) return;
    respondingRef.current = true;
    setResponding(true);
    void Promise.resolve(onRespond(response)).finally(() => {
      respondingRef.current = false;
      setResponding(false);
    });
  };
  // pi resolves a dialog with its own timeout. The dock closes after the same timeout.
  const expired = useRef(onTimeout);
  useEffect(() => {
    expired.current = onTimeout;
  }, [onTimeout]);
  useEffect(() => {
    if (!dialog.timeout) return;
    const timer = setTimeout(() => expired.current?.(), dialog.timeout);
    return () => clearTimeout(timer);
  }, [dialog.id, dialog.timeout]);
  const options = (dialog.options ?? []).filter(
    (option) => !/type something\.?$/i.test(option.trim()),
  );
  const approval =
    options.some((option) => /^allow once$/i.test(option.trim())) &&
    options.some((option) => /^deny$/i.test(option.trim()));

  const submitText = () => {
    if (text.trim()) respond({ value: text });
  };

  return (
    <div className="mx-auto w-full max-w-chat px-5 pb-2">
      <div className="overflow-hidden rounded-xl border border-brand/30 bg-surface shadow-float">
        <div className="flex items-start gap-2.5 border-b border-border/70 bg-brand-soft/40 px-3.5 py-2.5">
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border border-brand/30 bg-surface text-brand-ink">
            {dialog.method === "confirm" ? <CircleAlert size={11} /> : <HelpCircle size={11} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-label font-medium text-brand-ink">
                {dialog.method === "confirm"
                  ? t("Approval needed")
                  : dialog.method === "select"
                    ? t("Choose an answer")
                    : dialog.method === "editor"
                      ? t("Edit text")
                      : dialog.method === "custom"
                        ? t("Extension request")
                        : t("Input needed")}
              </span>
              {pending > 1 ? (
                <span className="rounded-full border border-brand/25 px-1.5 py-0.5 text-micro text-brand-ink">
                  {t("1 of {count}", { count: pending })}
                </span>
              ) : null}
            </div>
            {dialog.title ? (
              <div className="mt-1 whitespace-pre-wrap text-label font-medium leading-5">
                {dialog.title}
              </div>
            ) : null}
            {dialog.message ? (
              <div className="mt-1 whitespace-pre-wrap text-label leading-5 text-subtle">
                {dialog.message}
              </div>
            ) : null}
            {dialog.method === "custom" ? (
              <div className="mt-1.5 text-micro leading-5 text-faint">
                {t("This extension uses a custom UI. It is shown here as a text fallback.")}
                {dialog.fallbackMethod ? ` (${dialog.fallbackMethod})` : ""}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            disabled={responding}
            onClick={() => respond({ cancelled: true })}
            className="flex size-6 shrink-0 items-center justify-center rounded text-faint hover:bg-surface-2 hover:text-fg"
            aria-label={t("Cancel request")}
          >
            <X size={13} />
          </button>
        </div>

        <div className="px-3.5 py-2.5">
          {dialog.method === "confirm" ? (
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="md"
                disabled={responding}
                onClick={() => respond({ confirmed: false })}
              >
                {t("Deny")}
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={responding}
                onClick={() => respond({ confirmed: true })}
              >
                {t("Allow")}
              </Button>
            </div>
          ) : dialog.method === "select" ||
            (dialog.method === "custom" &&
              options.length > 0 &&
              dialog.options?.some((option) => option.trim() !== "") &&
              !dialog.placeholder) ? (
            <div>
              <div className="max-h-[260px] space-y-1 overflow-y-auto scroll-thin">
                {options.map((option, i) => (
                  <button
                    key={option}
                    type="button"
                    disabled={responding}
                    onClick={() => respond({ value: option })}
                    className="flex w-full items-start gap-2 rounded-md border border-border/70 bg-canvas px-2.5 py-2 text-left text-label leading-5 transition-colors hover:border-border-strong hover:bg-surface-2"
                  >
                    <span className="mt-0.5 w-4 shrink-0 text-right text-micro tabular-nums text-faint">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap">{option}</span>
                    <ArrowRight size={11} className="mt-1 shrink-0 text-faint" />
                  </button>
                ))}
              </div>
              {!approval ? (
                <div className="mt-2 flex gap-2">
                  <input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) submitText();
                      if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        respond({ cancelled: true });
                      }
                    }}
                    aria-label={t("Answer extension request")}
                    placeholder={t("Or type your own answer…")}
                    className="h-8 min-w-0 flex-1 rounded-md border border-control bg-canvas px-2.5 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
                  />
                  <Button
                    variant="outline"
                    size="md"
                    disabled={!text.trim() || responding}
                    onClick={submitText}
                  >
                    {t("Send")}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submitText();
                  }
                  if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    respond({ cancelled: true });
                  }
                }}
                aria-label={t("Answer extension request")}
                placeholder={dialog.placeholder ?? ""}
                rows={dialog.method === "editor" ? 6 : 3}
                autoFocus
                className="w-full resize-y rounded-md border border-control bg-canvas px-2.5 py-2 text-label leading-5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
              />
              <div className="mt-2 flex items-center justify-end gap-2">
                <span className="mr-auto text-micro text-faint">
                  {t("{combo} to send", { combo: formatCombo("Mod+Enter") })}
                </span>
                <Button
                  variant="primary"
                  size="md"
                  disabled={!text.trim() || responding}
                  onClick={submitText}
                >
                  {t("Send")}
                </Button>
              </div>
            </div>
          )}
          {dialog.timeout ? (
            <p className="mt-2 text-micro text-faint">
              {t("This request may resolve automatically after {seconds}s.", {
                seconds: Math.round(dialog.timeout / 1000),
              })}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

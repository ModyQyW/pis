import { Component, type ErrorInfo, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { t } from "../lib/i18n";

type State = { error: Error | null };

/** Stop one render failure from unmounting the whole desktop window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("PiS render error", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-canvas px-6 text-center"
      >
        <h1 className="text-title font-semibold">{t("PiS hit an error")}</h1>
        <p className="max-w-[520px] text-label leading-5 text-subtle">
          {t("The interface stopped after an unexpected error. Reload to open it again.")}
        </p>
        <pre className="max-w-[720px] overflow-auto rounded-md border border-border bg-surface px-3 py-2 text-left font-mono text-micro text-danger">
          {this.state.error.message}
        </pre>
        <Button variant="primary" size="md" onClick={() => window.location.reload()}>
          {t("Reload")}
        </Button>
      </div>
    );
  }
}

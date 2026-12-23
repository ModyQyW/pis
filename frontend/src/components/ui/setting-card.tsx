import type { ReactNode } from "react";

import { cn } from "../../lib/cn";

/** Surface shared by settings cards and full-width settings panels. */
export const settingCardSurface = "rounded-lg border border-border bg-surface px-3.5 py-3";

/** A settings card with a label and description on the left and a control on the right. */
export function SettingCard({
  label,
  description,
  disabled,
  children,
  className,
}: {
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-3",
        settingCardSurface,
        disabled ? "opacity-60" : null,
        className,
      )}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-label font-medium text-fg">{label}</div>
        {description ? <p className="mt-1 text-micro leading-5 text-faint">{description}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

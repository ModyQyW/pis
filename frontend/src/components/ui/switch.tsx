import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import type { ReactNode } from "react";

import { cn } from "../../lib/cn";

/** A switch row for boolean settings. The label and description stay readable. */
export function SwitchField({
  checked,
  onCheckedChange,
  disabled,
  label,
  description,
  ariaLabel,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  label: ReactNode;
  description?: ReactNode;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "flex items-center justify-between gap-4 rounded-lg border border-border bg-surface px-3.5 py-3",
        disabled ? "cursor-default opacity-60" : "cursor-pointer",
        className,
      )}
    >
      <span className="min-w-0">
        <span className="block text-label font-medium text-fg">{label}</span>
        {description ? (
          <span className="mt-1 block text-micro leading-5 text-faint">{description}</span>
        ) : null}
      </span>
      <SwitchPrimitive.Root
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next)}
        disabled={disabled}
        aria-label={ariaLabel}
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-control bg-surface-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] data-checked:border-brand data-checked:bg-brand data-disabled:cursor-default"
      >
        <SwitchPrimitive.Thumb className="block size-3.5 translate-x-[3px] rounded-full bg-surface shadow-sm transition-transform data-checked:translate-x-[19px] data-checked:bg-brand-fg" />
      </SwitchPrimitive.Root>
    </label>
  );
}

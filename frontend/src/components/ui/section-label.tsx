import { cn } from "../../lib/cn";
import type { ReactNode } from "react";

export function SectionLabel({
  children,
  className,
  group,
}: {
  children: ReactNode;
  className?: string;
  /** Mark a group heading with an accent bar and stronger contrast. */
  group?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-1.5 text-micro font-semibold uppercase tracking-label text-subtle",
        className,
      )}
    >
      {group ? (
        <span aria-hidden="true" className="h-3 w-0.5 shrink-0 rounded-full bg-brand" />
      ) : null}
      <span>{children}</span>
    </div>
  );
}

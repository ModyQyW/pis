import type { ReactNode } from "react";

/** A settings form section with an optional action and divider. */
export function FormSection({
  title,
  titleInfo,
  description,
  actions,
  divided,
  children,
}: {
  title: string;
  titleInfo?: ReactNode;
  description?: string;
  actions?: ReactNode;
  divided?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={
        divided
          ? "mb-7 border-t border-border pt-5 first:border-t-0 first:pt-0 last:mb-1"
          : "mb-7 last:mb-1"
      }
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 className="text-body-lg font-semibold tracking-tight text-fg">{title}</h2>
            {titleInfo}
          </div>
          {description ? (
            <p className="mt-1.5 max-w-[640px] text-label leading-5 text-faint">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

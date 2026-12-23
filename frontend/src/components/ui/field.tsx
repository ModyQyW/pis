import {
  cloneElement,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "../../lib/cn";

const controlClass =
  "w-full rounded-md border border-control bg-canvas px-2.5 text-body text-fg transition-colors placeholder:text-faint focus:border-brand focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] disabled:opacity-60";

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  const autoId = useId();
  let targetId = htmlFor;
  let content = children;
  if (!targetId && isValidElement<{ id?: string }>(children)) {
    if (children.props.id) {
      targetId = children.props.id;
    } else {
      targetId = autoId;
      content = cloneElement(children, { id: autoId });
    }
  }
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={targetId} className="text-label font-medium text-subtle">
        {label}
      </label>
      {content}
      {hint ? <p className="text-micro leading-5 text-faint">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(controlClass, "h-8", className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(controlClass, "py-2 leading-5", className)} {...props} />;
}

import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { useId, useState } from "react";
import { t } from "../lib/i18n";

export function WebPreviewDialog({
  open,
  onOpenChange,
  onPreview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPreview: (url: string) => void;
}) {
  const id = useId();
  const [url, setUrl] = useState("https://");
  const submit = () => {
    const value = url.trim();
    if (!/^https?:\/\//i.test(value)) return;
    onPreview(value);
    onOpenChange(false);
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="md">
          <DialogHeader
            title={t("Preview web page")}
            description={t("PiS fetches the page and shows its visible text.")}
            closeLabel={t("Close dialog")}
          />
          <form
            className="min-h-0 flex-1 px-5 py-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Field label={t("Page URL")} htmlFor={`${id}-url`}>
              <TextInput
                id={`${id}-url`}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder={t("https://example.com")}
                className="font-mono"
                spellCheck={false}
              />
            </Field>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" size="sm" type="button" onClick={() => onOpenChange(false)}>
                {t("Cancel")}
              </Button>
              <Button size="sm" type="submit" disabled={!/^https?:\/\//i.test(url.trim())}>
                {t("Preview")}
              </Button>
            </div>
          </form>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

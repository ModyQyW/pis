import * as Dialog from "@/components/ui/dialog-compat";
import {
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogSurface,
} from "@/components/ui/dialog-shell";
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
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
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
            </div>
            <DialogFooter>
              <Button variant="outline" size="md" type="button" onClick={() => onOpenChange(false)}>
                {t("Cancel")}
              </Button>
              <Button
                variant="primary"
                size="md"
                type="submit"
                disabled={!/^https?:\/\//i.test(url.trim())}
              >
                {t("Preview")}
              </Button>
            </DialogFooter>
          </form>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

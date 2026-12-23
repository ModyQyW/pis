import { useEffect } from "react";
import { api } from "../lib/api";
import { toast } from "../lib/toast";

/**
 * Intercept anchor clicks and open external URLs in the system browser.
 * Block relative and unsupported scheme links so they do not replace the app page.
 */
export function useExternalLinks() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href) return;
      if (/^(https?:|mailto:)/i.test(href)) {
        event.preventDefault();
        void api
          .openExternal(href)
          .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
      } else if (!anchor.hasAttribute("download") && !href.startsWith("#")) {
        // Downloads and in-page fragments stay allowed.
        event.preventDefault();
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
}

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { api } from "../lib/api";
import { codeFontStack, textFontStack } from "../lib/fonts";
import { setLocale } from "../lib/i18n";
import { toast } from "../lib/toast";
import { paletteOf, type Bootstrap, type Palette, type Theme } from "../lib/types";

/**
 * Manage theme, color palette, typography, locale, and per-workspace overrides.
 * Synchronize DOM attributes and CSS custom properties with the active settings.
 */
export function useAppearance({
  boot,
  workspacePath,
}: {
  boot: Bootstrap | null;
  workspacePath?: string;
}) {
  const [theme, setTheme] = useState<Theme>("system");
  const [colorPalette, setColorPalette] = useState<Palette>("amber");
  const [effectiveSendOnEnter, setEffectiveSendOnEnter] = useState<boolean | null>(null);

  const applyBootstrapAppearance = useCallback((next: Bootstrap) => {
    setTheme(next.settings.theme);
    setColorPalette(paletteOf(next.settings.palette));
  }, []);

  useEffect(() => {
    // Go resolves the "auto" locale against the operating system.
    if (boot) setLocale(boot.locale);
  }, [boot]);

  useEffect(() => {
    if (!workspacePath) {
      setEffectiveSendOnEnter(null);
      return;
    }
    let alive = true;
    void api
      .effectiveSettings(workspacePath)
      .then((resolved) => {
        if (!alive) return;
        setTheme(resolved.settings.theme);
        setColorPalette(paletteOf(resolved.settings.palette));
        setLocale(resolved.locale || boot?.locale || "en");
        setEffectiveSendOnEnter(resolved.settings.sendOnEnter);
      })
      .catch(() => {
        if (!alive || !boot) return;
        setTheme(boot.settings.theme);
        setColorPalette(paletteOf(boot.settings.palette));
        setLocale(boot.locale);
        setEffectiveSendOnEnter(null);
      });
    return () => {
      alive = false;
    };
  }, [workspacePath, boot]);

  useLayoutEffect(() => {
    if (!boot) return;
    const root = document.documentElement;
    root.style.setProperty("--font-sans", textFontStack(boot.settings.textFontFamily));
    root.style.setProperty("--font-mono", codeFontStack(boot.settings.codeFontFamily));
    root.style.setProperty("--text-body", `${boot.settings.textFontSize}px`);
    root.style.setProperty("--text-body-lg", `${boot.settings.textFontSize + 0.5}px`);
    root.style.setProperty("--code-font-size", `${boot.settings.codeFontSize}px`);
    root.style.setProperty("--ui-scale", String(boot.settings.uiFontSize / 14));
  }, [boot]);

  useEffect(() => {
    if (!boot) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && media.matches);
      document.documentElement.classList.toggle("dark", dark);
      document.documentElement.style.colorScheme =
        theme === "light" ? "light" : theme === "dark" ? "dark" : "light dark";
    };
    apply();
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme, boot]);

  useEffect(() => {
    if (!boot) return;
    document.documentElement.dataset.palette = colorPalette;
  }, [colorPalette, boot]);

  const chooseTheme = useCallback(async (next: Theme) => {
    setTheme(next);
    try {
      await api.setTheme(next);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const choosePalette = useCallback(async (next: Palette) => {
    setColorPalette(next);
    try {
      await api.setPreferences({ palette: next });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  return {
    theme,
    colorPalette,
    effectiveSendOnEnter,
    applyBootstrapAppearance,
    chooseTheme,
    choosePalette,
  };
}

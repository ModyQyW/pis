export type Locale = "en" | "zh";

import { zh } from "./i18n-zh";

/** The Chinese translation map; the coverage check imports it. */
export const zhTranslations: Readonly<Record<string, string>> = zh;

let locale: Locale = "en";
const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return locale;
}

export function setLocale(tag: string): void {
  const next: Locale = tag === "zh" ? "zh" : "en";
  if (next === locale) return;
  locale = next;
  document.documentElement.lang = next === "zh" ? "zh-Hans" : "en";
  for (const listener of listeners) listener();
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function t(source: string, vars?: Record<string, string | number>): string {
  const template = locale === "zh" ? (zh[source] ?? source) : source;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

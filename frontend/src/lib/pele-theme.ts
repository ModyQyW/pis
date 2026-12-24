export type PeleThemeToken = {
  pele: string;
  css: string;
  kind: "color" | "raw";
};

// Map Pele variables to PiS tokens. The inline fallback in each SVG keeps
// downloaded diagrams themed when page CSS variables are unavailable.
export const PELE_THEME_TOKENS: readonly PeleThemeToken[] = [
  { pele: "--pele-bg", css: "--background", kind: "color" },
  { pele: "--pele-fg", css: "--foreground", kind: "color" },
  { pele: "--pele-muted", css: "--muted-foreground", kind: "color" },
  { pele: "--pele-line", css: "--foreground", kind: "color" },
  { pele: "--pele-surface", css: "--surface-2", kind: "color" },
  { pele: "--pele-surface-alt", css: "--surface-3", kind: "color" },
  { pele: "--pele-border", css: "--control", kind: "color" },
  { pele: "--pele-accent", css: "--brand", kind: "color" },
  { pele: "--pele-critical", css: "--danger", kind: "color" },
  { pele: "--pele-error", css: "--danger", kind: "color" },
  { pele: "--pele-series-1", css: "--chart-1", kind: "color" },
  { pele: "--pele-series-2", css: "--chart-2", kind: "color" },
  { pele: "--pele-series-3", css: "--chart-3", kind: "color" },
  { pele: "--pele-series-4", css: "--chart-4", kind: "color" },
  { pele: "--pele-series-5", css: "--chart-5", kind: "color" },
  { pele: "--pele-series-6", css: "--chart-6", kind: "color" },
  { pele: "--pele-series-7", css: "--chart-7", kind: "color" },
  { pele: "--pele-series-8", css: "--chart-8", kind: "color" },
  { pele: "--pele-radius", css: "--radius", kind: "raw" },
  { pele: "--pele-font", css: "--font-mono", kind: "raw" },
  { pele: "--pele-font-mono", css: "--font-mono", kind: "raw" },
];

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;");
}

/** Insert CSS-variable fallbacks into the root SVG style attribute. */
export function injectPeleTheme(svg: string, fallbacks: Readonly<Record<string, string>>): string {
  const declarations = PELE_THEME_TOKENS.flatMap(({ pele, css }) => {
    const fallback = fallbacks[pele]?.trim();
    if (!fallback) return [];
    return [`${pele}:var(${css}, ${fallback});`];
  }).join("");
  if (!declarations) return svg;
  const open = /<svg\b[^>]*>/i.exec(svg);
  if (!open) return svg;
  const tag = open[0];
  const escaped = escapeAttribute(declarations);
  const nextTag = /\sstyle=(["'])/i.test(tag)
    ? tag.replace(
        /(\sstyle=)(["'])/i,
        (_, prefix: string, quote: string) => `${prefix}${quote}${escaped}`,
      )
    : tag.replace(/^<svg\b/i, (match) => `${match} style="${escaped}"`);
  return svg.slice(0, open.index) + nextTag + svg.slice(open.index + tag.length);
}

/** Read resolved theme values from the current document. */
export function collectPeleThemeFallbacks(): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof document === "undefined" || !document.body) return out;
  const rootStyle = getComputedStyle(document.documentElement);
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none";
  document.body.appendChild(probe);
  const colorProbes = new Map<string, HTMLElement>();
  try {
    for (const token of PELE_THEME_TOKENS) {
      if (!rootStyle.getPropertyValue(token.css).trim()) continue;
      if (token.kind === "raw") {
        const value = rootStyle.getPropertyValue(token.css).trim();
        if (value) out[token.pele] = value;
        continue;
      }
      let element = colorProbes.get(token.css);
      if (!element) {
        element = document.createElement("span");
        element.style.color = `var(${token.css})`;
        probe.appendChild(element);
        colorProbes.set(token.css, element);
      }
      const value = getComputedStyle(element).color.trim();
      if (value) out[token.pele] = value;
    }
  } finally {
    probe.remove();
  }
  return out;
}

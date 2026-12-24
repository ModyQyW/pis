import { describe, expect, it } from "vitest";
import { injectPeleTheme } from "./pele-theme";

describe("injectPeleTheme", () => {
  it("prepends fallback variables to the root SVG style", () => {
    const svg = '<svg style="max-width:100%;--_bg:var(--pele-bg,#fff)"><g /></svg>';
    const out = injectPeleTheme(svg, {
      "--pele-bg": "rgb(247, 246, 243)",
      "--pele-font": '"SF Mono", Menlo, monospace',
    });
    expect(out).toContain('style="--pele-bg:var(--background, rgb(247, 246, 243));');
    expect(out).toContain("--pele-font:var(--font-mono, &quot;SF Mono&quot;, Menlo, monospace);");
    expect(out).toContain("max-width:100%;--_bg:var(--pele-bg,#fff)");
    expect(out.endsWith("</svg>")).toBe(true);
  });

  it("adds a style attribute when the root SVG has none", () => {
    const svg = "<svg viewBox='0 0 10 10'><g /></svg>";
    const out = injectPeleTheme(svg, { "--pele-border": "rgb(1, 2, 3)" });
    expect(out).toBe(
      "<svg style=\"--pele-border:var(--control, rgb(1, 2, 3));\" viewBox='0 0 10 10'><g /></svg>",
    );
  });

  it("leaves SVGs unchanged when there is no theme data", () => {
    const svg = "<svg><g /></svg>";
    expect(injectPeleTheme(svg, {})).toBe(svg);
    expect(injectPeleTheme("not svg", { "--pele-bg": "red" })).toBe("not svg");
  });
});

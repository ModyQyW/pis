import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { createMathPlugin } from "@streamdown/math";
import { memo, useDeferredValue, useMemo, useSyncExternalStore } from "react";
import { Streamdown } from "streamdown";
import { createPelePlugin, type PeleRender } from "streamdown-pele";
import { codeFontStack } from "../lib/fonts";
import { collectPeleThemeFallbacks, injectPeleTheme } from "../lib/pele-theme";

const math = createMathPlugin({
  singleDollarTextMath: true,
  errorColor: "var(--danger)",
});

// streamdown-pele loads pele/lazy on the first diagram render, so messages
// without diagrams do not load the diagram renderer. Inline theme fallbacks
// keep downloaded SVG and PNG files themed outside the app.
const renderPele: PeleRender = async (source, options) => {
  // A static import would put the diagram renderer in the Markdown chunk.
  const { renderAsync } = await import("pele/lazy");
  const result = await renderAsync(source, options);
  return { ...result, svg: injectPeleTheme(result.svg, collectPeleThemeFallbacks()) };
};

let codeFontSnapshot = "";
let codeFontObserver: MutationObserver | null = null;
const codeFontSubscribers = new Set<() => void>();

function readCodeFont(): string {
  if (typeof document === "undefined") return codeFontStack("system");
  const value = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim();
  return value || codeFontStack("system");
}

function subscribeCodeFont(notify: () => void): () => void {
  codeFontSubscribers.add(notify);
  const current = readCodeFont();
  if (current !== codeFontSnapshot) codeFontSnapshot = current;
  if (
    typeof document !== "undefined" &&
    typeof MutationObserver !== "undefined" &&
    !codeFontObserver
  ) {
    codeFontObserver = new MutationObserver(() => {
      const next = readCodeFont();
      if (next === codeFontSnapshot) return;
      codeFontSnapshot = next;
      for (const subscriber of codeFontSubscribers) subscriber();
    });
    codeFontObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });
  }
  return () => {
    codeFontSubscribers.delete(notify);
    if (codeFontSubscribers.size === 0) {
      codeFontObserver?.disconnect();
      codeFontObserver = null;
      codeFontSnapshot = "";
    }
  };
}

function getCodeFontSnapshot(): string {
  if (!codeFontSnapshot) codeFontSnapshot = readCodeFont();
  return codeFontSnapshot;
}

function useCodeFont(): string {
  return useSyncExternalStore(subscribeCodeFont, getCodeFontSnapshot, () =>
    codeFontStack("system"),
  );
}

function MarkdownText({ text, streaming }: { text: string; streaming?: boolean }) {
  const value = useDeferredValue(text);
  const codeFont = useCodeFont();
  const plugins = useMemo(
    () => ({
      code,
      math,
      cjk,
      mermaid: createPelePlugin({ render: renderPele, renderOptions: { fontFamily: codeFont } }),
    }),
    [codeFont],
  );
  return (
    <Streamdown
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      className="streamdown-scope"
      plugins={plugins}
      shikiTheme={["github-light", "github-dark"]}
      codeBlockMaxHeight={420}
      linkSafety={{ enabled: false }}
      parseIncompleteMarkdown
    >
      {value}
    </Streamdown>
  );
}

export const Markdown = memo(MarkdownText);

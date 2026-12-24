import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { createMathPlugin } from "@streamdown/math";
import type * as MermaidPluginModule from "@streamdown/mermaid";
import type { MermaidConfig } from "@streamdown/mermaid";
import { memo, useDeferredValue, useMemo, useSyncExternalStore } from "react";
import { type DiagramPlugin, Streamdown } from "streamdown";

const math = createMathPlugin({
  singleDollarTextMath: true,
  errorColor: "var(--danger)",
});

let mermaidModule: Promise<typeof MermaidPluginModule> | null = null;

// Load the Mermaid renderer only when a message contains a diagram block.
function loadMermaid() {
  if (!mermaidModule) {
    mermaidModule = import("@streamdown/mermaid").catch((err) => {
      mermaidModule = null;
      throw err;
    });
  }
  return mermaidModule;
}

function createLazyMermaidPlugin(defaultConfig: MermaidConfig): DiagramPlugin {
  return {
    name: "mermaid",
    type: "diagram",
    language: "mermaid",
    getMermaid(config?: MermaidConfig) {
      let currentConfig: MermaidConfig = { ...defaultConfig, ...config };
      return {
        initialize(nextConfig: MermaidConfig) {
          currentConfig = { ...defaultConfig, ...nextConfig };
        },
        async render(id: string, source: string) {
          const { createMermaidPlugin } = await loadMermaid();
          return createMermaidPlugin({ config: currentConfig }).getMermaid().render(id, source);
        },
      };
    },
  };
}

const themeSubscribers = new Set<() => void>();
new MutationObserver(() => themeSubscribers.forEach((notify) => notify())).observe(
  document.documentElement,
  { attributes: true, attributeFilter: ["class"] },
);

/** The `.dark` class App toggles; Mermaid needs it at render, not at import. */
function useDarkMode() {
  return useSyncExternalStore(
    (notify) => {
      themeSubscribers.add(notify);
      return () => themeSubscribers.delete(notify);
    },
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );
}

const basePlugins = { code, math, cjk };

function MarkdownText({ text, streaming }: { text: string; streaming?: boolean }) {
  const value = useDeferredValue(text);
  const dark = useDarkMode();
  const plugins = useMemo(
    () => ({
      ...basePlugins,
      mermaid: createLazyMermaidPlugin({
        theme: dark ? "dark" : "default",
        fontFamily: '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
      }),
    }),
    [dark],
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

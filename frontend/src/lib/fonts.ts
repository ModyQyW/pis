export type FontFamilyOption = {
  id: string;
  label: string;
};

/** Built-in non-code font families. Ids match internal/settings. */
export const TEXT_FONT_FAMILIES: FontFamilyOption[] = [
  { id: "system", label: "System default" },
  { id: "sf-pro", label: "SF Pro Text" },
  { id: "segoe", label: "Segoe UI" },
  { id: "inter", label: "Inter" },
  { id: "noto-sans", label: "Noto Sans" },
  { id: "ibm-plex", label: "IBM Plex Sans" },
  { id: "serif", label: "Serif" },
];

/** Built-in code font families. Ids match internal/settings. */
export const CODE_FONT_FAMILIES: FontFamilyOption[] = [
  { id: "system", label: "System default" },
  { id: "sf-mono", label: "SF Mono" },
  { id: "jetbrains-mono", label: "JetBrains Mono" },
  { id: "fira-code", label: "Fira Code" },
  { id: "cascadia-code", label: "Cascadia Code" },
  { id: "ibm-plex-mono", label: "IBM Plex Mono" },
  { id: "menlo", label: "Menlo" },
  { id: "consolas", label: "Consolas" },
];

export const TEXT_FONT_SIZES = [12, 13, 13.5, 14, 15, 16, 17, 18] as const;

const TEXT_FONT_STACKS: Record<string, string> = {
  system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif',
  "sf-pro": '"SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  segoe: '"Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  inter: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  "noto-sans":
    '"Noto Sans", "Noto Sans SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  "ibm-plex": '"IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: 'Georgia, "Times New Roman", "Noto Serif SC", serif',
};

const CODE_FONT_STACKS: Record<string, string> = {
  system: '"SF Mono", "JetBrains Mono", "Cascadia Code", Menlo, Consolas, monospace',
  "sf-mono": '"SF Mono", ui-monospace, Menlo, monospace',
  "jetbrains-mono": '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace',
  "fira-code": '"Fira Code", ui-monospace, "SF Mono", Menlo, monospace',
  "cascadia-code": '"Cascadia Code", ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  "ibm-plex-mono": '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  menlo: "Menlo, ui-monospace, monospace",
  consolas: "Consolas, ui-monospace, Menlo, monospace",
};

/** Resolves a text font id to a CSS font stack. Unknown ids use the system stack. */
export function textFontStack(id: string | undefined | null): string {
  return TEXT_FONT_STACKS[id ?? "system"] ?? TEXT_FONT_STACKS.system!;
}

/** Resolves a code font id to a CSS font stack. Unknown ids use the system stack. */
export function codeFontStack(id: string | undefined | null): string {
  return CODE_FONT_STACKS[id ?? "system"] ?? CODE_FONT_STACKS.system!;
}

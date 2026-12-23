// Gate: every t/tr key has a Chinese translation and no stale Chinese keys remain.
import fs from "node:fs";
import path from "node:path";
import { zhTranslations } from "../frontend/src/lib/i18n.ts";

const root = path.resolve("frontend/src");
const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) files.push(full);
  }
}
walk(root);

// Dynamic keys come from fixed runtime sets that the frontend already owns.
// Add a new expression only when its values are covered by a translation test.
const dynamicExpressions = new Set([
  "BINDING_LABELS[action]",
  "a.group",
  "a.label",
  "entry.label",
  "entry.name",
  "entry.note",
  "finding.severity",
  "group",
  "id",
  "kind",
  "label",
  "labelFor(tool.name)",
  "level",
  "note",
  "option.charAt(0).toUpperCase() + option.slice(1)",
  "prompt",
  "run.status",
  "selected.status",
  "stateLabel[state]",
  "text",
]);

function firstArgument(text, openParen) {
  let depth = 1;
  let quote = null;
  for (let i = openParen + 1; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return text.slice(openParen + 1, i);
    } else if (ch === "," && depth === 1) {
      return text.slice(openParen + 1, i);
    }
  }
  return null;
}

function topLevelTernary(text) {
  let depth = 0;
  let quote = null;
  let question = -1;
  let nested = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    if (depth !== 0) continue;
    if (ch === "?" && text[i + 1] !== "." && text[i + 1] !== "?") {
      if (question < 0) question = i;
      else nested++;
    } else if (ch === ":" && question >= 0) {
      if (nested > 0) nested--;
      else {
        return {
          yes: text.slice(question + 1, i),
          no: text.slice(i + 1),
        };
      }
    }
  }
  return null;
}

function translationLiterals(text) {
  const ternary = topLevelTernary(text);
  if (!ternary) return literalsIn(text);
  return [...translationLiterals(ternary.yes), ...translationLiterals(ternary.no)];
}

function literalsIn(text) {
  const found = [];
  const literal = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\$]|\\.)*)`/g;
  for (const match of text.matchAll(literal)) {
    let key = match[1] ?? match[2] ?? match[3];
    if (!key || !/[\p{L}]/u.test(key)) continue;
    if (match[1] !== undefined) {
      try {
        key = JSON.parse(`"${key}"`);
      } catch {}
    }
    found.push(key);
  }
  return found;
}

const call = /\b(?:t|tr)\(/g;
const missing = new Map();
const unknownDynamic = new Map();
let sourceText = "";
for (const file of files) {
  if (
    file.endsWith(`${path.sep}i18n.ts`) ||
    file.endsWith(`${path.sep}i18n-zh.ts`) ||
    file.endsWith(`${path.sep}mygo.ts`)
  ) {
    continue;
  }
  const text = fs.readFileSync(file, "utf8");
  sourceText += `${text}\n`;
  if (file.includes(".test.")) continue;
  for (const match of text.matchAll(call)) {
    const openParen = match.index + match[0].length - 1;
    const arg = firstArgument(text, openParen);
    if (arg === null) continue;
    const keys = translationLiterals(arg);
    if (keys.length === 0) {
      const expression = arg.trim().replace(/\s+/g, " ");
      if (expression && /[A-Za-z_]/.test(expression) && !dynamicExpressions.has(expression)) {
        const id = `${path.relative(".", file)}:${text.slice(0, match.index).split("\n").length}`;
        if (!unknownDynamic.has(expression)) unknownDynamic.set(expression, []);
        unknownDynamic.get(expression).push(id);
      }
      continue;
    }
    for (const key of keys) {
      if (!(key in zhTranslations)) {
        const line = text.slice(0, match.index).split("\n").length;
        const id = `${path.relative(".", file)}:${line}`;
        if (!missing.has(key)) missing.set(key, []);
        missing.get(key).push(id);
      }
    }
  }
}

if (missing.size > 0 || unknownDynamic.size > 0) {
  if (missing.size > 0) {
    console.error(`i18n coverage: ${missing.size} key(s) have no Chinese translation:`);
    for (const [key, places] of [...missing].sort(([a], [b]) => a.localeCompare(b))) {
      console.error(
        `  ${JSON.stringify(key)} — ${places.slice(0, 3).join(", ")}${places.length > 3 ? ` (+${places.length - 3})` : ""}`,
      );
    }
  }
  if (unknownDynamic.size > 0) {
    console.error(
      `i18n coverage: ${unknownDynamic.size} dynamic t/tr expression(s) are not allowlisted:`,
    );
    for (const [expression, places] of [...unknownDynamic].sort(([a], [b]) => a.localeCompare(b))) {
      console.error(
        `  ${expression} — ${places.slice(0, 3).join(", ")}${places.length > 3 ? ` (+${places.length - 3})` : ""}`,
      );
    }
  }
  process.exit(1);
}

// File preview kinds come from Go, so these keys are translated dynamically.
const dynamicKeys = new Set(["database", "notebook", "document", "pdf"]);
const extras = Object.keys(zhTranslations).filter((key) => {
  if (dynamicKeys.has(key)) return false;
  return (
    !sourceText.includes(JSON.stringify(key)) &&
    !sourceText.includes(`'${key}'`) &&
    !sourceText.includes(`\`${key}\``)
  );
});
if (extras.length > 0) {
  console.error(
    `i18n coverage: ${extras.length} translation key(s) are not used in frontend source:`,
  );
  for (const key of extras.sort()) console.error(`  ${JSON.stringify(key)}`);
  process.exit(1);
}
console.log(
  `i18n coverage: checked ${files.length} files; all literal and conditional t/tr keys translated, dynamic expressions allowlisted, and no stale keys remain`,
);

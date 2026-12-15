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

const call = /\b(?:t|tr)\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\$]|\\.)*)`)/g;
const missing = new Map();
let sourceText = "";
for (const file of files) {
  if (file.endsWith(`${path.sep}i18n.ts`) || file.endsWith(`${path.sep}mygo.ts`)) continue;
  const text = fs.readFileSync(file, "utf8");
  sourceText += `${text}\n`;
  if (file.includes(".test.")) continue;
  for (const match of text.matchAll(call)) {
    let key = match[1] ?? match[2] ?? match[3];
    if (!key || !/[\p{L}]/u.test(key)) continue;
    if (match[1] !== undefined) {
      try {
        key = JSON.parse(`"${key}"`);
      } catch {}
    }
    if (!(key in zhTranslations)) {
      const before = text.slice(0, match.index).split("\n");
      const line = before.length;
      const id = `${path.relative(".", file)}:${line}`;
      if (!missing.has(key)) missing.set(key, []);
      missing.get(key).push(id);
    }
  }
}

if (missing.size > 0) {
  console.error(`i18n coverage: ${missing.size} key(s) have no Chinese translation:`);
  for (const [key, places] of [...missing].sort(([a], [b]) => a.localeCompare(b))) {
    console.error(
      `  ${JSON.stringify(key)} — ${places.slice(0, 3).join(", ")}${places.length > 3 ? ` (+${places.length - 3})` : ""}`,
    );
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
  `i18n coverage: checked ${files.length} files; all literal t/tr keys translated and no stale keys remain`,
);

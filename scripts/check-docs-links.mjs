// Gate: check local Markdown links and heading anchors in all doc sets.
import fs from "node:fs";
import path from "node:path";

const roots = ["docs-user/en", "docs-user/zh", "docs-dev"];
const extra = ["README.md", "README.zh.md"].filter((file) => fs.existsSync(file));
const files = [];
function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".md")) files.push(full);
  }
}
for (const root of roots) walk(root);
files.push(...extra);

function slugify(text) {
  const plain = text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_~]/g, "")
    .trim()
    .toLowerCase();
  let slug = "";
  for (const ch of plain) {
    if (/[\p{L}\p{N}_-]/u.test(ch)) slug += ch;
    else if (/\s/.test(ch)) slug += "-";
  }
  slug = slug.replace(/-+/g, "-").replace(/^-|-$/g, "");
  return slug;
}

function anchorsOf(text) {
  const counts = new Map();
  const anchors = new Set();
  let fence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const explicit = line.match(/\{#([^}]+)\}\s*$/);
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!heading) continue;
    let slug = slugify(heading[2].replace(/\s*\{#[^}]+\}\s*$/, ""));
    if (explicit) slug = explicit[1];
    const count = counts.get(slug) ?? 0;
    counts.set(slug, count + 1);
    anchors.add(count === 0 ? slug : `${slug}-${count}`);
    if (explicit) anchors.add(explicit[1]);
  }
  return anchors;
}

const anchorCache = new Map();
function getAnchors(file) {
  if (!anchorCache.has(file)) {
    anchorCache.set(file, anchorsOf(fs.readFileSync(file, "utf8")));
  }
  return anchorCache.get(file);
}

const links = [];
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  let fence = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const cleaned = line.replace(/`[^`]*`/g, "");
    const re = /!?\[[^\]]*\]\(([^)]+)\)/g;
    for (const match of cleaned.matchAll(re)) {
      let target = match[1].trim();
      if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
      target = target.split(/\s+["']/)[0];
      if (!target || /^(https?:|mailto:|tel:|data:|javascript:)/i.test(target)) continue;
      links.push({ file, line: i + 1, target });
    }
  }
}

const errors = [];
function resolveSitePath(decoded) {
  const rel = decoded.replace(/^\/+/, "");
  const lang = rel === "zh" || rel.startsWith("zh/") ? "zh" : "en";
  const inside = lang === "zh" ? rel.replace(/^zh\/?/, "") : rel;
  const asset = path.resolve("docs-user/public", inside);
  if (inside && fs.existsSync(asset) && fs.statSync(asset).isFile()) return asset;
  let page = inside;
  if (page === "" || page.endsWith("/")) page += "index";
  const candidates = [
    path.resolve("docs-user", lang, `${page}.md`),
    path.resolve("docs-user", lang, page, "index.md"),
    path.resolve("docs-user", lang, page, "README.md"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
}

for (const { file, line, target } of links) {
  const hashIndex = target.indexOf("#");
  const pathPart = hashIndex >= 0 ? target.slice(0, hashIndex) : target;
  const anchorPart = hashIndex >= 0 ? target.slice(hashIndex + 1) : "";
  const queryIndex = pathPart.indexOf("?");
  const rawPath = queryIndex >= 0 ? pathPart.slice(0, queryIndex) : pathPart;
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {}
  let dest = decoded.startsWith("/")
    ? resolveSitePath(decoded)
    : decoded
      ? path.resolve(path.dirname(file), decoded)
      : path.resolve(file);
  if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) {
    const readme = path.join(dest, "README.md");
    dest = fs.existsSync(readme) ? readme : path.join(dest, "index.md");
  }
  if (!fs.existsSync(dest)) {
    errors.push(`${file}:${line}: missing link target ${target}`);
    continue;
  }
  if (anchorPart && dest.endsWith(".md")) {
    const anchor = decodeURIComponent(anchorPart).toLowerCase();
    if (!getAnchors(dest).has(anchor)) {
      errors.push(`${file}:${line}: missing anchor #${anchorPart}`);
    }
  }
}

// Every internal Go package must have a row in both architecture pages.
const packages = fs
  .readdirSync("internal", { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() &&
      fs.readdirSync(path.join("internal", entry.name)).some((file) => file.endsWith(".go")),
  )
  .map((entry) => entry.name)
  .sort();
for (const doc of ["docs-dev/architecture.md", "docs-dev/architecture.zh.md"]) {
  const text = fs.readFileSync(doc, "utf8");
  for (const name of packages) {
    if (!text.includes(`| \`internal/${name}\` |`)) {
      errors.push(`${doc}: missing table row for internal/${name}`);
    }
  }
}

if (errors.length > 0) {
  console.error(`docs links: ${errors.length} problem(s):`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}
console.log(`docs links: checked ${links.length} local links in ${files.length} files`);

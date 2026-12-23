/**
 * Fails the build if dist/ is not safe to wrap in a WebView:
 *  - no absolute asset paths (every src/href must be relative)
 *  - no http(s) references anywhere in the shipped HTML, JS or CSS
 *  - no missing assets referenced by index.html
 *
 * Size is a soft target, not a gate: dist past SOFT_TARGET_KB prints a warning and
 * still passes. Nothing here fails on bytes alone.
 *
 *   node tools/check-dist.mjs        (npm run check)
 */
const SOFT_TARGET_KB = 400;
import fs from "node:fs";
import path from "node:path";

const DIST = path.join(process.cwd(), "dist");
if (!fs.existsSync(DIST)) {
  console.error("dist/ is missing — run: npm run build");
  process.exit(1);
}

const problems = [];
const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");

const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
for (const ref of refs) {
  if (ref.startsWith("data:")) continue;
  if (ref.startsWith("/")) problems.push(`absolute path in index.html: ${ref}`);
  if (/^https?:/i.test(ref)) problems.push(`remote reference in index.html: ${ref}`);
  const target = path.join(DIST, ref.replace(/^\.\//, ""));
  if (!ref.startsWith("data:") && !fs.existsSync(target)) problems.push(`missing asset: ${ref}`);
}

const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(js|css|html|json)$/.test(entry.name)) files.push(full);
  }
};
walk(DIST);

for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const hits = [...text.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
  for (const hit of hits) {
    // sourcemap URLs and schema namespaces are not network calls
    if (/w3\.org|sourceMappingURL|schema\.org/.test(hit)) continue;
    problems.push(`${path.relative(DIST, file)}: ${hit}`);
  }
}

const bytes = files.reduce((sum, f) => sum + fs.statSync(f).size, 0);
const kb = bytes / 1024;
console.log(
  `dist: ${files.length} files, ${kb.toFixed(0)} KB of ${SOFT_TARGET_KB} KB soft target, ${refs.length} local refs`,
);
if (kb > SOFT_TARGET_KB) {
  console.warn(`soft target exceeded: ${(kb - SOFT_TARGET_KB).toFixed(0)} KB over — offline, so not a failure`);
}
if (problems.length) {
  console.error("not wrap-safe:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("wrap-safe: relative paths, no remote references, every referenced asset present");

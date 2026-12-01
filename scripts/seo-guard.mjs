/**
 * scripts/seo-guard.mjs
 * Automated SEO, Schema, Redirect & Rendering Regression Guard (Phases 3 & 7).
 */
import fs from 'node:fs';
import path from 'node:path';

const WEB_SRC = path.resolve(process.cwd(), 'apps/web/src');
let failures = 0;

function fail(msg) {
  console.error('[SEO-GUARD FAIL]', msg);
  failures++;
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

// 1. Static rendering & metadata checks on public marketing pages
const marketingDir = path.join(WEB_SRC, 'app', '(marketing)');
const seenTitles = new Map();
const seenCanonPaths = new Map();

for (const file of walk(marketingDir)) {
  if (!file.endsWith('page.tsx') || file.includes(`${path.sep}auth${path.sep}`)) continue;
  const src = fs.readFileSync(file, 'utf8');
  const rel = path.relative(process.cwd(), file);

  if (/\b(cookies|headers)\s*\(/.test(src)) {
    fail(`Public marketing page reads cookies()/headers(): ${rel}`);
  }
  if (!src.includes('buildPublicMetadata')) {
    fail(`Public marketing page missing buildPublicMetadata(): ${rel}`);
  }

  const titleMatch = /title:\s*['"`]([^'"`]+)['"`]/.exec(src);
  if (titleMatch) {
    const t = titleMatch[1];
    if (seenTitles.has(t)) {
      fail(`Duplicate metadata title "${t}" in ${rel} and ${seenTitles.get(t)}`);
    }
    seenTitles.set(t, rel);
  }

  const pathMatch = /path:\s*['"`]([^'"`]+)['"`]/.exec(src);
  if (pathMatch) {
    const p = pathMatch[1];
    if (seenCanonPaths.has(p)) {
      fail(`Duplicate canonical path "${p}" in ${rel} and ${seenCanonPaths.get(p)}`);
    }
    seenCanonPaths.set(p, rel);
  }
}

// 2. Ensure no fabricated aggregateRating schema exists anywhere
for (const file of walk(WEB_SRC)) {
  if (!/\.(ts|tsx)$/.test(file)) continue;
  const src = fs.readFileSync(file, 'utf8');
  if (src.includes('aggregateRating')) {
    fail(`Forbidden aggregateRating schema found in: ${path.relative(process.cwd(), file)}`);
  }
}

// 3. Ensure /auth and /data-deletion-status layouts enforce noindex
for (const layoutPath of [
  path.join(WEB_SRC, 'app', '(marketing)', 'auth', 'layout.tsx'),
  path.join(WEB_SRC, 'app', 'data-deletion-status', 'layout.tsx'),
]) {
  if (!fs.existsSync(layoutPath)) {
    fail(`Missing noindex layout: ${path.relative(process.cwd(), layoutPath)}`);
  } else {
    const src = fs.readFileSync(layoutPath, 'utf8');
    if (!src.includes('index: false')) {
      fail(`Layout missing index: false: ${path.relative(process.cwd(), layoutPath)}`);
    }
  }
}

// 4. Verify JSON-LD serializer escapes '<'
const jsonldSrc = fs.readFileSync(path.join(WEB_SRC, 'lib', 'seo', 'jsonld.ts'), 'utf8');
if (!jsonldSrc.includes("replace(/</g, '\\\\u003c')")) {
  fail('serializeJsonLd must escape "<" as "\\u003c"');
}

if (failures > 0) {
  console.error(`[SEO-GUARD] Failed with ${failures} violation(s).`);
  process.exit(1);
}
console.log(
  `[SEO-GUARD] PASS: Checked ${seenTitles.size} public titles, ${seenCanonPaths.size} canonical paths, noindex layouts, and JSON-LD escaping.`
);

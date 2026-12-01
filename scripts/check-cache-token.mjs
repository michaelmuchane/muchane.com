#!/usr/bin/env node
// Cache-busting guard (MUCHANECOM-18). Node built-ins only, no deps.
//
//   node scripts/check-cache-token.mjs            check; exit 0 = pass
//   node scripts/check-cache-token.mjs --record   write scripts/cache-manifest.json
//
// The convention (DECISIONS.md "Cache-busting convention"): every local
// stylesheet, script and the changelog fetch carry one sitewide ?v=<token>.
// Any change to the content of a versioned asset bumps the token everywhere.
// This script makes that mechanical:
//   1. every ?v= reference in public/ uses the same token;
//   2. every local <link rel=stylesheet>, <script src> and the changelog fetch
//      carries a token;
//   3. every HTML page references the same set of versioned assets;
//   4. the sha256 of each versioned asset matches scripts/cache-manifest.json
//      unless the token changed since the manifest was recorded, and the
//      manifest is re-recorded whenever the token changes;
//   5. files under public/media/ and the favicon are unversioned, so they must never change in
//      place: a changed file must be renamed (new URL), a new or removed file
//      needs --record.
// The manifest lives in scripts/ so it is never served (CLAUDE.md commandment
// 4), is tracked, and changes in the same diff as the token bump.

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const MANIFEST = join(ROOT, 'scripts', 'cache-manifest.json');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const rel = (p) => relative(PUBLIC, p).split('\\').join('/');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

const files = walk(PUBLIC);
const htmlFiles = files.filter((f) => f.endsWith('.html'));
const jsFiles = files.filter((f) => f.endsWith('.js'));

const failures = [];
const fail = (m) => failures.push(m);

// --- collect ?v= references ---
const REF = /(["'(=])((?:\/|\.\/)?[\w./-]+?)\?v=([\w.-]+)/g;
const refs = []; // { file, path, token }
for (const f of [...htmlFiles, ...jsFiles]) {
  const src = readFileSync(f, 'utf8');
  let m;
  while ((m = REF.exec(src)) !== null) {
    refs.push({ file: rel(f), path: m[2].replace(/^\.?\//, ''), token: m[3] });
  }
}

const tokens = [...new Set(refs.map((r) => r.token))];
if (tokens.length === 0) fail('no ?v= references found in public/');
if (tokens.length > 1) {
  for (const t of tokens) {
    const where = refs.filter((r) => r.token === t).map((r) => r.file);
    fail(`token ?v=${t} used by ${[...new Set(where)].length} file(s): ${[...new Set(where)].slice(0, 4).join(', ')}`);
  }
  fail(`more than one ?v= token in use: ${tokens.join(', ')}`);
}
const token = tokens[0];
for (const t of tokens) {
  if (!/^\d+$/.test(t)) fail(`token ?v=${t} is not a plain integer; the convention is ?v=<N> and a higher N on every bump`);
}

// --- every local stylesheet / script / preload and the changelog fetch has a token ---
// Tags are parsed attribute by attribute, so attribute order, quote style and
// data-href lookalikes do not matter.
const TAG = /<(link|script)\b[^>]*>/gi;
const ATTR = /(?<![\w-])(rel|href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;
const isRemote = (u) => /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(u) || /^[a-z][a-z0-9+.-]*:/i.test(u);
for (const f of htmlFiles) {
  const src = readFileSync(f, 'utf8');
  let t;
  while ((t = TAG.exec(src)) !== null) {
    const attrs = {};
    let a;
    ATTR.lastIndex = 0;
    while ((a = ATTR.exec(t[0])) !== null) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4];
    let url = null;
    if (t[1].toLowerCase() === 'script') url = attrs.src;
    else if (/\b(stylesheet|preload|modulepreload|prefetch)\b/i.test(attrs.rel || '')) url = attrs.href;
    if (!url || isRemote(url)) continue;
    if (!/\?v=[\w.-]+$/.test(url)) fail(`${rel(f)}: local asset without ?v=: ${url}`);
  }
}
for (const f of jsFiles) {
  const src = readFileSync(f, 'utf8');
  const re = /["']([^"'\s]*changelog\.json[^"'\s]*)["']/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (!/\?v=[\w.-]+$/.test(m[1])) fail(`${rel(f)}: changelog.json fetch without ?v=: ${m[1]}`);
  }
}
// CSS must not pull in other local CSS: an @import would bypass the token.
for (const f of files.filter((x) => x.endsWith('.css'))) {
  if (/@import\b/.test(readFileSync(f, 'utf8'))) fail(`${rel(f)}: @import is not allowed; link the stylesheet with a ?v= token instead`);
}

// --- page parity ---
const sets = new Map();
for (const f of htmlFiles) {
  const set = refs.filter((r) => r.file === rel(f)).map((r) => r.path).sort().join(',');
  if (!sets.has(set)) sets.set(set, []);
  sets.get(set).push(rel(f));
}
if (sets.size > 1) {
  for (const [set, pages] of sets) fail(`pages [${pages.join(', ')}] reference: ${set || '(nothing)'}`);
  fail('HTML pages do not all reference the same versioned assets');
}

// --- hashes ---
const versioned = [...new Set(refs.map((r) => r.path))].sort();
for (const a of versioned) {
  if (!existsSync(join(PUBLIC, a))) fail(`versioned asset referenced but missing: ${a}`);
}
const mediaDir = join(PUBLIC, 'media');
// Unversioned served assets: everything under media/ plus the favicon.
const media = [
  ...(existsSync(mediaDir) ? walk(mediaDir).map(rel) : []),
  ...(existsSync(join(PUBLIC, 'favicon.svg')) ? ['favicon.svg'] : []),
].sort();

const current = {
  token,
  assets: Object.fromEntries(versioned.filter((a) => existsSync(join(PUBLIC, a))).map((a) => [a, sha(join(PUBLIC, a))])),
  media: Object.fromEntries(media.map((m) => [m, sha(join(PUBLIC, m))])),
};

let manifest = null;
if (existsSync(MANIFEST)) manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));

const RECORD = process.argv.includes('--record');

if (RECORD) {
  if (failures.length) {
    console.error('Refusing to record: fix these first.\n' + failures.map((x) => '  ' + x).join('\n'));
    process.exit(1);
  }
  if (manifest) {
    const sameToken = manifest.token === current.token;
    const a = Number(manifest.token), b = Number(current.token);
    if (!sameToken && b <= a) {
      console.error(`Refusing to record: ?v=${current.token} is not newer than the recorded ?v=${manifest.token}. A reused token can serve stale cached content; use a higher one.`);
      process.exit(1);
    }
    if (sameToken) {
      const changed = Object.keys(current.assets).filter((a) => manifest.assets[a] && manifest.assets[a] !== current.assets[a]);
      if (changed.length) {
        console.error(`Refusing to record: ${changed.join(', ')} changed but the token is still ?v=${current.token}. Bump the token everywhere first.`);
        process.exit(1);
      }
    }
    const mediaChanged = Object.keys(current.media).filter((m) => manifest.media[m] && manifest.media[m] !== current.media[m]);
    if (mediaChanged.length) {
      console.error(`Refusing to record: ${mediaChanged.join(', ')} changed in place. /media/ is unversioned; give the new file a new name and update the references.`);
      process.exit(1);
    }
  }
  writeFileSync(MANIFEST, JSON.stringify(current, null, 2) + '\n');
  console.log(`Recorded ?v=${current.token}: ${Object.keys(current.assets).length} versioned assets, ${Object.keys(current.media).length} media files.`);
  process.exit(0);
}

if (!manifest) {
  fail('scripts/cache-manifest.json is missing; run with --record');
} else {
  if (manifest.token === current.token) {
    for (const a of Object.keys(current.assets)) {
      if (!manifest.assets[a]) fail(`${a} is versioned but not in the manifest; run --record`);
      else if (manifest.assets[a] !== current.assets[a]) {
        fail(`${a} changed but the token is still ?v=${token}; bump ?v= everywhere, then run --record`);
      }
    }
  } else {
    fail(`token is ?v=${current.token} but the manifest records ?v=${manifest.token}; run --record`);
  }
  for (const a of Object.keys(manifest.assets)) {
    if (!current.assets[a]) fail(`${a} is in the manifest but no longer referenced; run --record`);
  }
  for (const m of Object.keys(current.media)) {
    if (!manifest.media[m]) fail(`public/${m} is new; run --record`);
    else if (manifest.media[m] !== current.media[m]) {
      fail(`public/${m} changed in place; /media/ is unversioned, so rename the file and update its references`);
    }
  }
  for (const m of Object.keys(manifest.media)) {
    if (!current.media[m]) fail(`public/${m} was removed; run --record`);
  }
}

if (failures.length) {
  console.error('Cache guard FAILED:\n' + failures.map((x) => '  ' + x).join('\n'));
  process.exit(1);
}
console.log(`Cache guard OK: ?v=${token}, ${Object.keys(current.assets).length} versioned assets, ${Object.keys(current.media).length} media files.`);

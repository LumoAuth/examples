#!/usr/bin/env node
/**
 * Reads the catalog and reports on it.
 *
 *   node scripts/build-catalog.mjs            summary + coverage gaps
 *   node scripts/build-catalog.mjs --check    the same, exit 1 on a schema problem
 *   node scripts/build-catalog.mjs --strict   also exit 1 on a coverage gap
 *   node scripts/build-catalog.mjs --json     the entries as JSON on stdout
 *
 * A schema problem is a page that the catalog cannot read: no catalog block,
 * an unknown type or status, a key that is not in taxonomy/. A coverage gap
 * is a feature, standard or package in taxonomy/ that no entry names: the
 * catalog is meant to show all of them, so a gap is work to do.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {collect, coverageGaps, STATUSES, TYPES, SITE_DIR} = require('./lib/catalog.cjs');

const args = new Set(process.argv.slice(2));
const result = collect();
const {entries, problems} = result;

if (args.has('--json')) {
  process.stdout.write(JSON.stringify(entries, null, 2) + '\n');
  process.exit(problems.length ? 1 : 0);
}

const listed = entries.filter((e) => e.type !== 'guide' && !e.isIndex);
const count = (list, key) =>
  list.reduce((acc, e) => ({...acc, [e[key]]: (acc[e[key]] ?? 0) + 1}), {});

console.log(`Catalog: ${listed.length} entries, ${entries.length - listed.length} guide and index pages`);
const byType = count(listed, 'type');
for (const type of TYPES) {
  if (!byType[type]) continue;
  const ofType = listed.filter((e) => e.type === type);
  const byStatus = count(ofType, 'status');
  const parts = STATUSES.filter((s) => byStatus[s]).map((s) => `${byStatus[s]} ${s}`);
  console.log(`  ${type.padEnd(12)} ${String(ofType.length).padStart(3)}   ${parts.join(', ')}`);
}

const gaps = coverageGaps(result);
const gapCount = gaps.features.length + gaps.standards.length + gaps.packages.length;
if (gapCount > 0) {
  console.log(`\nCoverage gaps (${gapCount}): in taxonomy/, named by no entry`);
  for (const f of gaps.features) console.log(`  feature   ${f.key}  (${f.label})`);
  for (const s of gaps.standards) console.log(`  standard  ${s.key}  (${s.label})`);
  for (const p of gaps.packages) console.log(`  package   ${p.name}`);
} else {
  console.log('\nCoverage: every feature, standard and package in taxonomy/ is named by at least one entry.');
}

// What is shown by code that already runs (ready or draft), for the roadmap.
const built = coverageGaps(result, {statuses: ['ready', 'draft']});
console.log(
  `Shown by code that exists today: ` +
    `${result.taxonomy.features.length - built.features.length}/${result.taxonomy.features.length} features, ` +
    `${result.taxonomy.standards.length - built.standards.length}/${result.taxonomy.standards.length} standards, ` +
    `${result.taxonomy.packages.length - built.packages.length}/${result.taxonomy.packages.length} packages.`,
);

// Every docs path must be a page of docs.lumoauth.dev. The check runs when a
// checkout of the docs repository is next to this one, or LUMO_DOCS_DIR names
// its docs/ folder.
const docsDir = process.env.LUMO_DOCS_DIR ?? path.resolve(SITE_DIR, '..', '..', 'docs', 'docs');
if (fs.existsSync(docsDir)) {
  // `mcp/index` is a file of the docs and no address: the site serves it at `mcp`.
  const isPage = (p) => !p.endsWith('/index') && ['.md', '.mdx', '/index.md', '/index.mdx'].some((ext) => fs.existsSync(path.join(docsDir, p + ext)));
  for (const e of entries) {
    for (const d of e.docs) if (!isPage(d)) problems.push(`${e.file}: catalog.docs has "${d}", which is not a page of the docs`);
  }
  for (const f of result.taxonomy.features) {
    if (f.docs && !isPage(f.docs)) problems.push(`taxonomy/features.json: "${f.key}" points at "${f.docs}", which is not a page of the docs`);
  }
  console.log(`Docs links: checked against ${path.relative(process.cwd(), docsDir)}`);
} else {
  console.log('Docs links: not checked (no docs checkout found; set LUMO_DOCS_DIR)');
}

if (problems.length > 0) {
  console.error(`\nSchema problems (${problems.length}):`);
  for (const p of problems) console.error(`  - ${p}`);
}

if ((args.has('--check') || args.has('--strict')) && problems.length > 0) process.exit(1);
if (args.has('--strict') && gapCount > 0) process.exit(1);

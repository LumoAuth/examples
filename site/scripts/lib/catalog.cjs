/**
 * The catalog reader. One place that turns the Markdown files under catalog/
 * into the list of entries that everything else uses: the sidebars, the
 * catalog plugin (data for the React components), the checks and OUTLINE.md.
 *
 * The front matter of each page is the only source. Nothing here is written
 * by hand a second time. See ../../../AUTHORING.md for the schema.
 *
 * CommonJS on purpose: sidebars.js and docusaurus.config.js load it with
 * require(), and the .mjs scripts import it through createRequire.
 */
const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');

const SITE_DIR = path.resolve(__dirname, '..', '..');
const CONTENT_DIR = path.join(SITE_DIR, 'catalog');
const TAXONOMY_DIR = path.join(SITE_DIR, 'taxonomy');

/** Entry types. `guide` pages are prose (overviews, installation); they get a
 *  sidebar place but never appear in a grid or in the coverage reports. */
const TYPES = ['guide', 'component', 'pattern', 'hosted-page', 'recipe', 'starter', 'app'];

/**
 * ready   = the page is complete and its code runs as written.
 * draft   = working code exists somewhere in the LumoAuth repositories; the
 *           page is an outline until the code is moved here and checked.
 * planned = nothing is built yet; the page is the specification.
 */
const STATUSES = ['ready', 'draft', 'planned'];

const LIST_FIELDS = ['packages', 'sdks', 'frameworks', 'features', 'standards', 'docs'];

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(TAXONOMY_DIR, name), 'utf8'));
}

function loadTaxonomy() {
  return {
    sections: readJson('sections.json'),
    features: readJson('features.json'),
    standards: readJson('standards.json'),
    packages: readJson('packages.json'),
    sdks: readJson('sdks.json'),
    frameworks: readJson('frameworks.json'),
  };
}

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith('_') || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (/\.mdx?$/.test(name)) out.push(full);
  }
  return out;
}

function asList(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

/**
 * @returns {{entries: object[], problems: string[], taxonomy: object}}
 * `problems` are schema errors (unknown keys, missing fields). The callers
 * decide whether they stop the build.
 */
function collect() {
  const taxonomy = loadTaxonomy();
  const known = {
    features: new Set(taxonomy.features.map((f) => f.key)),
    standards: new Set(taxonomy.standards.map((s) => s.key)),
    packages: new Set(taxonomy.packages.map((p) => p.name)),
    sdks: new Set(taxonomy.sdks.map((s) => s.key)),
    frameworks: new Set(taxonomy.frameworks.map((f) => f.key)),
  };
  const sections = new Map(taxonomy.sections.map((s) => [s.key, s]));

  const entries = [];
  const problems = [];
  const seen = new Set();

  for (const file of walk(CONTENT_DIR)) {
    const rel = path.relative(CONTENT_DIR, file).split(path.sep).join('/');
    const {data} = matter(fs.readFileSync(file, 'utf8'));
    const docId = rel.replace(/\.mdx?$/, '');
    const id = docId.replace(/(^|\/)index$/, '') || 'index';
    const sectionKey = rel.split('/')[0].replace(/\.mdx?$/, '');
    const c = data.catalog;
    const where = `catalog/${rel}`;

    if (!c || typeof c !== 'object') {
      problems.push(`${where}: no "catalog" block in the front matter`);
      continue;
    }
    if (!data.title) problems.push(`${where}: no title`);
    if (!data.description) problems.push(`${where}: no description (it is the card text)`);
    if (!TYPES.includes(c.type)) problems.push(`${where}: catalog.type "${c.type}" is not one of ${TYPES.join(', ')}`);
    const status = c.status ?? (c.type === 'guide' ? 'ready' : undefined);
    if (!STATUSES.includes(status)) problems.push(`${where}: catalog.status "${c.status}" is not one of ${STATUSES.join(', ')}`);
    const section = sections.get(sectionKey);
    if (!section) problems.push(`${where}: the folder "${sectionKey}" is not a section in taxonomy/sections.json`);
    const isIndex = /(^|\/)index$/.test(docId);
    if (section && !isIndex && c.group && !section.groups.includes(c.group)) {
      problems.push(`${where}: group "${c.group}" is not listed for section "${sectionKey}" in taxonomy/sections.json`);
    }
    if (!isIndex && !c.group) problems.push(`${where}: no catalog.group`);
    if (seen.has(id)) problems.push(`${where}: a second page has the id "${id}"`);
    seen.add(id);

    const entry = {
      id,
      docId,
      file: where,
      section: sectionKey,
      permalink: '/' + (isIndex ? id.replace(/^index$/, '') + (id === 'index' ? '' : '/') : id),
      title: String(data.title ?? id),
      label: String(data.sidebar_label ?? data.title ?? id),
      description: String(data.description ?? ''),
      type: c.type,
      status,
      group: c.group ?? null,
      order: typeof c.order === 'number' ? c.order : 500,
      tier: c.tier ?? null,
      source: c.source ?? null,
      stack: c.stack ?? null,
      isIndex,
    };
    for (const field of LIST_FIELDS) {
      entry[field] = asList(c[field]);
      if (known[field]) {
        for (const key of entry[field]) {
          if (!known[field].has(key)) {
            problems.push(`${where}: catalog.${field} has "${key}", which is not in taxonomy/${field}.json`);
          }
        }
      }
    }
    // A hosted page has no code of its own: its pictures come from
    // scripts/capture-hosted.mjs, and the manifest says which exist.
    if (status === 'ready' && !['guide', 'hosted-page'].includes(c.type) && !entry.source) {
      problems.push(`${where}: a ready entry needs catalog.source (where its code is)`);
    }
    entries.push(entry);
  }

  entries.sort((a, b) =>
    a.section.localeCompare(b.section) || a.order - b.order || a.title.localeCompare(b.title));
  return {entries, problems, taxonomy};
}

/** Features, standards and packages that no listed entry demonstrates. */
function coverageGaps({entries, taxonomy}, {statuses = STATUSES} = {}) {
  const listed = entries.filter((e) => e.type !== 'guide' && statuses.includes(e.status));
  const used = (field) => new Set(listed.flatMap((e) => e[field]));
  const features = used('features');
  const standards = used('standards');
  const packages = used('packages');
  return {
    features: taxonomy.features.filter((f) => !features.has(f.key)),
    standards: taxonomy.standards.filter((s) => !standards.has(s.key)),
    packages: taxonomy.packages.filter((p) => !packages.has(p.name)),
  };
}

/** True when planned entries are left out of this build. */
function hidePlanned() {
  return process.env.CATALOG_HIDE_PLANNED === '1';
}

function visibleEntries(entries) {
  return hidePlanned() ? entries.filter((e) => e.status !== 'planned') : entries;
}

/** Docusaurus sidebars, one per section: the index page, then each group. */
function buildSidebars() {
  const {entries, taxonomy} = collect();
  const visible = visibleEntries(entries);
  const sidebars = {};
  for (const section of taxonomy.sections) {
    const inSection = visible.filter((e) => e.section === section.key);
    if (inSection.length === 0) continue;
    const items = [];
    const index = inSection.find((e) => e.isIndex);
    if (index) items.push({type: 'doc', id: index.docId, label: section.indexLabel ?? 'Overview'});
    for (const group of section.groups) {
      const members = inSection.filter((e) => !e.isIndex && e.group === group);
      if (members.length === 0) continue;
      items.push({
        type: 'category',
        label: group,
        collapsible: true,
        collapsed: section.collapsed === true,
        items: members.map((e) => ({
          type: 'doc',
          id: e.docId,
          label: e.label,
          className: `sidebar-status-${e.status}`,
        })),
      });
    }
    sidebars[section.key] = items;
  }
  return sidebars;
}

module.exports = {
  SITE_DIR,
  CONTENT_DIR,
  TYPES,
  STATUSES,
  collect,
  coverageGaps,
  hidePlanned,
  visibleEntries,
  buildSidebars,
  loadTaxonomy,
};

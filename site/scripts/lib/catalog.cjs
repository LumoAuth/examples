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

// ---------------------------------------------------------------- recipes
const RECIPES_DIR = path.resolve(SITE_DIR, '..', 'recipes');
const STARTERS_DIR = path.resolve(SITE_DIR, '..', 'starters');
const APPS_DIR = path.resolve(SITE_DIR, '..', 'apps');

const EXT_PRISM = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.jsx': 'jsx',
  '.mjs': 'js',
  '.cjs': 'js',
  '.json': 'json',
  '.vue': 'markup',
  '.html': 'markup',
  '.xml': 'markup',
  '.csproj': 'markup',
  '.css': 'css',
  '.py': 'python',
  '.go': 'go',
  '.mod': 'go',
  '.java': 'java',
  '.cs': 'csharp',
  '.php': 'php',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.toml': 'toml',
  '.sh': 'bash',
  '.http': 'http',
  '.env': 'bash',
  '.example': 'bash',
  '.txt': 'text',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.properties': 'ini',
  '.conf': 'ini',
  '.ldif': 'ini',
};

function prismLang(filePath) {
  const base = path.basename(filePath);
  if (base === 'Dockerfile' || base.startsWith('Dockerfile.')) return 'docker';
  if (base.startsWith('.env')) return 'bash';
  if (base === 'go.mod') return 'go';
  const ext = path.extname(base).toLowerCase();
  return EXT_PRISM[ext] ?? (ext ? ext.slice(1) : 'text');
}

/** The languages of a recipe: the tab label, and the highlighter for each file type. */
const RECIPE_LANGUAGES = {
  js: {label: 'Node.js', prism: {'.mjs': 'js', '.js': 'js', '.ts': 'ts', '.tsx': 'tsx', '.jsx': 'jsx', '.json': 'json', '.vue': 'markup', '.html': 'markup'}},
  python: {label: 'Python', prism: {'.py': 'python', '.txt': 'text', '.toml': 'toml'}},
  go: {label: 'Go', prism: {'.go': 'go'}},
  php: {label: 'PHP', prism: {'.php': 'php', '.yaml': 'yaml'}},
  java: {label: 'Java', prism: {'.java': 'java', '.properties': 'properties', '.xml': 'markup'}},
  csharp: {label: 'C#', prism: {'.cs': 'csharp', '.json': 'json'}},
  http: {label: 'curl', prism: {'.sh': 'bash', '.http': 'http'}},
  cli: {label: 'lumo CLI', prism: {'.sh': 'bash'}},
};

/**
 * How far the code of one language was checked.
 * run      = it ran against a LumoAuth organization and gave the output of the page
 * compiled = it compiles or passes a type check; it was not run against an organization
 * no       = it was written from the source of the SDK and the docs, and not run
 */
const RECIPE_CHECKS = {
  run: 'Run against a LumoAuth organization.',
  compiled: 'Compiles. Not run against an organization.',
  no: 'Not run.',
};

/** Every recipe folder: the ones that hold a recipe.json, as "<area>/<name>". */
function listRecipeDirs() {
  if (!fs.existsSync(RECIPES_DIR)) return [];
  const out = [];
  for (const area of fs.readdirSync(RECIPES_DIR).sort()) {
    const areaDir = path.join(RECIPES_DIR, area);
    if (area.startsWith('_') || area.startsWith('.') || !fs.statSync(areaDir).isDirectory()) continue;
    for (const name of fs.readdirSync(areaDir).sort()) {
      if (fs.existsSync(path.join(areaDir, name, 'recipe.json'))) out.push(`${area}/${name}`);
    }
  }
  return out;
}

/** Reads and checks one recipe.json. `id` is "<area>/<name>". */
function readRecipe(id) {
  const dir = path.join(RECIPES_DIR, id);
  const file = path.join(dir, 'recipe.json');
  const problems = [];
  if (!fs.existsSync(file)) return {recipe: null, dir, problems};
  let recipe;
  try {
    recipe = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return {recipe: null, dir, problems: [`recipes/${id}/recipe.json: ${error.message}`]};
  }
  const where = `recipes/${id}/recipe.json`;
  if (!Array.isArray(recipe.languages)) problems.push(`${where}: no "languages" list`);
  if (recipe.steps && !RECIPE_CHECKS[recipe.steps]) problems.push(`${where}: steps "${recipe.steps}" is not one of ${Object.keys(RECIPE_CHECKS).join(', ')}`);
  const tabs = (recipe.languages ?? []).map((l) => l.id ?? l.key);
  if (new Set(tabs).size !== tabs.length) problems.push(`${where}: two entries of "languages" have the same key. Give the second one an "id" and a "label".`);
  for (const l of recipe.languages ?? []) {
    if (!RECIPE_LANGUAGES[l.key]) problems.push(`${where}: language "${l.key}" is not one of ${Object.keys(RECIPE_LANGUAGES).join(', ')}`);
    if (!RECIPE_CHECKS[l.checked]) problems.push(`${where}: ${l.key}.checked "${l.checked}" is not one of ${Object.keys(RECIPE_CHECKS).join(', ')}`);
    if (!Array.isArray(l.files) || l.files.length === 0) problems.push(`${where}: ${l.key} has no files`);
    for (const f of l.files ?? []) if (!fs.existsSync(path.join(dir, f))) problems.push(`${where}: ${l.key} names ${f}, which does not exist`);
  }
  if (recipe.setup?.file && !fs.existsSync(path.join(dir, recipe.setup.file))) problems.push(`${where}: setup names ${recipe.setup.file}, which does not exist`);
  return {recipe, dir, problems};
}

// ---------------------------------------------------------------- starters
/** Every starter folder that holds a starter.json, as "<slug>". */
function listStarterDirs() {
  if (!fs.existsSync(STARTERS_DIR)) return [];
  return fs
    .readdirSync(STARTERS_DIR)
    .sort()
    .filter((name) => !name.startsWith('_') && !name.startsWith('.') && fs.existsSync(path.join(STARTERS_DIR, name, 'starter.json')));
}

/** Reads and checks one starter.json. `id` is "<slug>". */
function readStarter(id) {
  const dir = path.join(STARTERS_DIR, id);
  const file = path.join(dir, 'starter.json');
  const problems = [];
  if (!fs.existsSync(file)) return {starter: null, dir, problems};
  let starter;
  try {
    starter = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return {starter: null, dir, problems: [`starters/${id}/starter.json: ${error.message}`]};
  }
  const where = `starters/${id}/starter.json`;
  if (!RECIPE_CHECKS[starter.checked]) {
    problems.push(`${where}: checked "${starter.checked}" is not one of ${Object.keys(RECIPE_CHECKS).join(', ')}`);
  }
  if (!Array.isArray(starter.files) || starter.files.length === 0) {
    problems.push(`${where}: no "files" list`);
  }
  for (const f of starter.files ?? []) {
    const filePath = typeof f === 'string' ? f : f?.path;
    if (!filePath) problems.push(`${where}: a file entry has no path`);
    else if (!fs.existsSync(path.join(dir, filePath))) problems.push(`${where}: names ${filePath}, which does not exist`);
  }
  if (starter.envFile && !fs.existsSync(path.join(dir, starter.envFile))) {
    problems.push(`${where}: envFile names ${starter.envFile}, which does not exist`);
  }
  return {starter, dir, problems};
}

// ---------------------------------------------------------------- apps
/** Every app folder that holds an app.json, as "<slug>". */
function listAppDirs() {
  if (!fs.existsSync(APPS_DIR)) return [];
  return fs
    .readdirSync(APPS_DIR)
    .sort()
    .filter((name) => !name.startsWith('_') && !name.startsWith('.') && fs.existsSync(path.join(APPS_DIR, name, 'app.json')));
}

/** Reads and checks one app.json. `id` is "<slug>". */
function readApp(id) {
  const dir = path.join(APPS_DIR, id);
  const file = path.join(dir, 'app.json');
  const problems = [];
  if (!fs.existsSync(file)) return {app: null, dir, problems};
  let app;
  try {
    app = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return {app: null, dir, problems: [`apps/${id}/app.json: ${error.message}`]};
  }
  const where = `apps/${id}/app.json`;
  if (!RECIPE_CHECKS[app.checked]) {
    problems.push(`${where}: checked "${app.checked}" is not one of ${Object.keys(RECIPE_CHECKS).join(', ')}`);
  }
  if (!Array.isArray(app.parts) || app.parts.length === 0) {
    problems.push(`${where}: no "parts" list`);
  }
  const partIds = new Set();
  for (const p of app.parts ?? []) {
    if (!p.id || !p.label) problems.push(`${where}: every part needs "id" and "label"`);
    if (p.id) {
      if (partIds.has(p.id)) problems.push(`${where}: duplicate part id "${p.id}"`);
      partIds.add(p.id);
    }
    if (p.checked && !RECIPE_CHECKS[p.checked]) {
      problems.push(`${where}: part ${p.id}.checked "${p.checked}" is not one of ${Object.keys(RECIPE_CHECKS).join(', ')}`);
    }
    if (!Array.isArray(p.files) || p.files.length === 0) {
      problems.push(`${where}: part "${p.id}" has no files`);
    }
    for (const f of p.files ?? []) {
      const filePath = typeof f === 'string' ? f : f?.path;
      if (!filePath) problems.push(`${where}: part "${p.id}" has a file entry with no path`);
      else if (!fs.existsSync(path.join(dir, filePath))) problems.push(`${where}: part "${p.id}" names ${filePath}, which does not exist`);
    }
  }
  for (const field of ['envFile', 'compose']) {
    if (app[field] && !fs.existsSync(path.join(dir, app[field]))) {
      problems.push(`${where}: ${field} names ${app[field]}, which does not exist`);
    }
  }
  if (app.seed?.file && !fs.existsSync(path.join(dir, app.seed.file))) {
    problems.push(`${where}: seed names ${app.seed.file}, which does not exist`);
  }
  if (app.e2e?.file && !fs.existsSync(path.join(dir, app.e2e.file))) {
    problems.push(`${where}: e2e names ${app.e2e.file}, which does not exist`);
  }
  if (!fs.existsSync(path.join(dir, 'README.md'))) {
    problems.push(`${where}: apps/${id}/README.md does not exist`);
  }
  return {app, dir, problems};
}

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
    // A recipe that is not planned has its code in ../recipes/<area>/<name>/.
    if (c.type === 'recipe' && sectionKey === 'recipes') {
      const recipeId = id.replace(/^recipes\//, '');
      const {recipe, problems: found} = readRecipe(recipeId);
      problems.push(...found);
      if (status === 'ready' && !recipe) {
        problems.push(`${where}: status is ready, and recipes/${recipeId}/recipe.json does not exist`);
      }
      if (recipe) {
        const checks = (recipe.languages ?? []).map((l) => l.checked);
        entry.checked = Object.fromEntries((recipe.languages ?? []).map((l) => [l.key, l.checked]));
        // "ready" is a claim that every language ran.
        // A recipe with no code is a walk through the portal: "steps" says
        // whether somebody followed it on a live organization.
        if (recipe.steps) checks.push(recipe.steps);
        if (status === 'ready' && (checks.length === 0 || checks.some((k) => k !== 'run'))) {
          problems.push(`${where}: status is ready, and not every language of the recipe has checked "run"`);
        }
        const langs = new Set((recipe.languages ?? []).map((l) => l.key));
        const sdks = new Set(asList(c.sdks));
        for (const k of langs) if (!sdks.has(k)) problems.push(`${where}: the recipe has code for "${k}", which catalog.sdks does not list`);
        for (const k of sdks) if (!langs.has(k)) problems.push(`${where}: catalog.sdks lists "${k}", and the recipe has no code for it`);
      }
    }
    if (c.type === 'starter' && sectionKey === 'starters') {
      const starterId = id.replace(/^starters\//, '');
      const {starter, problems: found} = readStarter(starterId);
      problems.push(...found);
      if (starter) {
        entry.checked = starter.checked;
        if (status === 'ready' && starter.checked !== 'run') {
          problems.push(`${where}: status is ready, and starters/${starterId}/starter.json has checked "${starter.checked}" (must be "run")`);
        }
      }
    }
    if (c.type === 'app' && sectionKey === 'apps') {
      const appId = id.replace(/^apps\//, '');
      const {app, problems: found} = readApp(appId);
      problems.push(...found);
      if (app) {
        entry.checked = app.checked;
        if (status === 'ready' && app.checked !== 'run') {
          problems.push(`${where}: status is ready, and apps/${appId}/app.json has checked "${app.checked}" (must be "run")`);
        }
      }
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
  RECIPES_DIR,
  STARTERS_DIR,
  APPS_DIR,
  prismLang,
  RECIPE_LANGUAGES,
  RECIPE_CHECKS,
  listRecipeDirs,
  readRecipe,
  listStarterDirs,
  readStarter,
  listAppDirs,
  readApp,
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

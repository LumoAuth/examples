#!/usr/bin/env node
/**
 * Builds the data of the application pages. The source of an application is a
 * folder in ../apps/<slug>/ with an app.json, README.md, .env.example,
 * compose.yaml, seed script, application parts, and e2e test.
 *
 * For each application it writes src/generated/apps/<slug>.json so the site
 * renders the actual runnable source files directly from ../apps/<slug>/.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {SITE_DIR, prismLang, readApp, listAppDirs} = require('./lib/catalog.cjs');

const OUT = path.join(SITE_DIR, 'src', 'generated', 'apps');
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.writeFileSync(file, text);
};

const problems = [];
const wanted = new Set();
let count = 0;

for (const id of listAppDirs()) {
  const {app, dir, problems: found} = readApp(id);
  problems.push(...found);
  if (!app) continue;
  const text = (file) => fs.readFileSync(path.join(dir, file), 'utf8').replace(/\s+$/, '') + '\n';
  const data = {
    id,
    env: (app.env ?? []).map((e) => (typeof e === 'string' ? {name: e} : e)),
    envFile: app.envFile
      ? {
          path: app.envFile,
          language: prismLang(app.envFile),
          content: text(app.envFile),
        }
      : null,
    compose: app.compose
      ? {
          path: app.compose,
          language: prismLang(app.compose),
          content: text(app.compose),
        }
      : null,
    seed: app.seed
      ? {
          ...app.seed,
          language: app.seed.file ? prismLang(app.seed.file) : 'js',
          content: app.seed.file ? text(app.seed.file) : undefined,
        }
      : null,
    e2e: app.e2e
      ? {
          ...app.e2e,
          language: app.e2e.file ? prismLang(app.e2e.file) : 'js',
          content: app.e2e.file ? text(app.e2e.file) : undefined,
        }
      : null,
    run: app.run ?? null,
    parts: (app.parts ?? []).map((p) => ({
      id: p.id,
      label: p.label,
      dir: p.dir ?? null,
      checked: p.checked ?? app.checked,
      note: p.note ?? null,
      files: (p.files ?? []).map((f) => {
        const filePath = typeof f === 'string' ? f : f.path;
        return {
          path: filePath,
          description: typeof f === 'string' ? '' : (f.description ?? ''),
          language: prismLang(filePath),
          content: text(filePath),
        };
      }),
    })),
    checked: app.checked,
    checkedOn: app.checkedOn ?? null,
    checkNote: app.checkNote ?? null,
  };
  const target = path.join(OUT, `${id}.json`);
  wanted.add(target);
  write(target, JSON.stringify(data, null, 2) + '\n');
  count++;
}

const walk = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    : [];
for (const file of walk(OUT)) if (!wanted.has(file)) fs.unlinkSync(file);

if (problems.length) {
  console.error(`Apps: ${problems.length} problem(s)\n` + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log(`Apps: ${count} built`);

#!/usr/bin/env node
/**
 * Builds the data of the starter pages. The source of a starter is a folder in
 * ../starters/<slug>/ with a starter.json and its runnable project files.
 *
 * For each starter it writes src/generated/starters/<slug>.json, which holds
 * the text of every listed file and .env.example. The starter page imports that
 * file, so the code shown on the site is always the real code in the folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {SITE_DIR, prismLang, readStarter, listStarterDirs} = require('./lib/catalog.cjs');

const OUT = path.join(SITE_DIR, 'src', 'generated', 'starters');
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.writeFileSync(file, text);
};

const problems = [];
const wanted = new Set();
let count = 0;

for (const id of listStarterDirs()) {
  const {starter, dir, problems: found} = readStarter(id);
  problems.push(...found);
  if (!starter) continue;
  const text = (file) => fs.readFileSync(path.join(dir, file), 'utf8').replace(/\s+$/, '') + '\n';
  const data = {
    id,
    create: starter.create ?? null,
    run: starter.run ?? null,
    env: (starter.env ?? []).map((e) => (typeof e === 'string' ? {name: e} : e)),
    envFile: starter.envFile
      ? {
          path: starter.envFile,
          language: prismLang(starter.envFile),
          content: text(starter.envFile),
        }
      : null,
    files: (starter.files ?? []).map((f) => {
      const filePath = typeof f === 'string' ? f : f.path;
      return {
        path: filePath,
        description: typeof f === 'string' ? '' : (f.description ?? ''),
        language: prismLang(filePath),
        content: text(filePath),
      };
    }),
    checked: starter.checked,
    checkedOn: starter.checkedOn ?? null,
    checkNote: starter.checkNote ?? null,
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
  console.error(`Starters: ${problems.length} problem(s)\n` + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log(`Starters: ${count} built`);

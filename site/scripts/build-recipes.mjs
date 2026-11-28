#!/usr/bin/env node
/**
 * Builds the data of the recipe pages. The source of a recipe is a folder in
 * ../recipes/<area>/<name>/ with a recipe.json (see ../recipes/README.md)
 * and one sub-folder for each language.
 *
 * For each recipe it writes src/generated/recipes/<area>/<name>.json, which
 * holds the text of every file. The page imports that file, so the code on a
 * page is the code in the folder, and it is part of the static HTML.
 *
 * `npm start` and `npm run build` run it first.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {SITE_DIR, RECIPE_LANGUAGES, RECIPE_CHECKS, readRecipe, listRecipeDirs} = require('./lib/catalog.cjs');

const OUT = path.join(SITE_DIR, 'src', 'generated', 'recipes');
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.writeFileSync(file, text);
};

const problems = [];
const wanted = new Set();
let count = 0;
for (const id of listRecipeDirs()) {
  const {recipe, dir, problems: found} = readRecipe(id);
  problems.push(...found);
  if (!recipe) continue;
  const text = (file) => fs.readFileSync(path.join(dir, file), 'utf8').replace(/\s+$/, '') + '\n';
  const data = {
    id,
    env: (recipe.env ?? []).map((e) => (typeof e === 'string' ? {name: e} : e)),
    setup: recipe.setup ? {...recipe.setup, content: recipe.setup.file ? text(recipe.setup.file) : undefined} : null,
    languages: (recipe.languages ?? []).map((l) => ({
      key: l.key,
      id: l.id ?? l.key,
      label: l.label ?? RECIPE_LANGUAGES[l.key]?.label ?? l.key,
      run: l.run ?? null,
      checked: l.checked,
      note: l.note ?? null,
      files: l.files.map((file) => ({
        path: file,
        language: RECIPE_LANGUAGES[l.key]?.prism?.[path.extname(file)] ?? path.extname(file).slice(1),
        content: text(file),
      })),
    })),
    steps: recipe.steps ?? null,
    output: recipe.output ?? null,
    checkedOn: recipe.checkedOn ?? null,
    checkNote: recipe.checkNote ?? null,
  };
  const target = path.join(OUT, `${id}.json`);
  wanted.add(target);
  write(target, JSON.stringify(data, null, 2) + '\n');
  count++;
}

// Remove the data of a recipe that no longer exists.
const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);
for (const file of walk(OUT)) if (!wanted.has(file)) fs.unlinkSync(file);

if (problems.length) {
  console.error(`Recipes: ${problems.length} problem(s)\n` + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log(`Recipes: ${count} built`);

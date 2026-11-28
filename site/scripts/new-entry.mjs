#!/usr/bin/env node
/**
 * Creates a new catalog page from a template.
 *
 *   npm run new -- <type> <path> "<Title>" [--group "<Group>"]
 *
 *   npm run new -- recipe recipes/approvals/teams "Approve in Microsoft Teams" --group Approvals
 *   npm run new -- component components/user-menu "User menu" --group User
 *   npm run new -- app apps/fieldnote "Fieldnote" --group "Product applications"
 *
 * <type> is one of the files in templates/. <path> is the page path under
 * catalog/, without the extension: its first folder is the section. The page
 * starts as `planned`. Fill in the front matter, then run `npm run check`.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {SITE_DIR, CONTENT_DIR, loadTaxonomy} = require('./lib/catalog.cjs');

const args = process.argv.slice(2);
const groupFlag = args.indexOf('--group');
const group = groupFlag >= 0 ? args.splice(groupFlag, 2)[1] : undefined;
const [type, pagePath, title] = args;

const templates = fs
  .readdirSync(path.join(SITE_DIR, 'templates'))
  .map((f) => f.replace(/\.mdx$/, ''));

function fail(message) {
  console.error(message);
  console.error('\nUsage: npm run new -- <type> <path> "<Title>" [--group "<Group>"]');
  console.error(`Types: ${templates.join(', ')}`);
  process.exit(1);
}

if (!type || !pagePath || !title) fail('Give a type, a path and a title.');
if (!templates.includes(type)) fail(`"${type}" is not a template.`);

const rel = pagePath.replace(/^catalog\//, '').replace(/\.mdx?$/, '');
const sectionKey = rel.split('/')[0];
const section = loadTaxonomy().sections.find((s) => s.key === sectionKey);
if (!section) fail(`"${sectionKey}" is not a section. Sections: ${loadTaxonomy().sections.map((s) => s.key).join(', ')}`);
if (group && !section.groups.includes(group)) {
  fail(`"${group}" is not a group of "${sectionKey}". Groups: ${section.groups.join(', ')}`);
}

const target = path.join(CONTENT_DIR, `${rel}.mdx`);
if (fs.existsSync(target)) fail(`catalog/${rel}.mdx exists already.`);

const slug = path.basename(rel);
const name = title.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''));
const text = fs
  .readFileSync(path.join(SITE_DIR, 'templates', `${type}.mdx`), 'utf8')
  .replaceAll('__TITLE__', title)
  .replaceAll('__GROUP__', group ?? section.groups[0])
  .replaceAll('__SLUG__', slug)
  .replaceAll('__NAME__', name.charAt(0).toUpperCase() + name.slice(1));

fs.mkdirSync(path.dirname(target), {recursive: true});
fs.writeFileSync(target, text);
console.log(`Created catalog/${rel}.mdx`);
if (!group) console.log(`Its group is "${section.groups[0]}". Change catalog.group if that is wrong.`);
console.log('Next: fill in the front matter, then run `npm run check`.');

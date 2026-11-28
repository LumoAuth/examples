#!/usr/bin/env node
/**
 * A fast syntax check of catalog pages, without a build of the site:
 *
 *   node scripts/check-mdx.mjs catalog/recipes/oauth/dpop.mdx [more files or folders]
 *
 * It compiles each page with MDX, which finds the errors that stop a build:
 * an unclosed tag, a stray "{" or "<" in the text, a broken import. It does
 * not check links. `npm run build` does that.
 */
import fs from 'node:fs';
import path from 'node:path';
import {compile} from '@mdx-js/mdx';
import matter from 'gray-matter';

const files = process.argv.slice(2).flatMap((arg) => {
  if (!fs.existsSync(arg)) return [arg];
  if (!fs.statSync(arg).isDirectory()) return [arg];
  return fs.readdirSync(arg, {recursive: true}).filter((f) => f.endsWith('.mdx')).map((f) => path.join(arg, f));
});
let bad = 0;
for (const file of files) {
  try {
    const {content, data} = matter(fs.readFileSync(file, 'utf8'));
    if (!data.title || !data.catalog) throw new Error('the front matter has no title or no catalog block');
    // A heading id ({#name}) is Docusaurus syntax, not MDX.
    await compile(content.replace(/^(#{1,6} .*?)\s*\{#[\w-]+\}\s*$/gm, '$1'), {format: 'mdx'});
  } catch (error) {
    bad++;
    const at = error.line ? `:${error.line}:${error.column}` : '';
    console.error(`${file}${at}: ${error.reason ?? error.message}`);
  }
}
console.log(`${files.length - bad} of ${files.length} page(s) compile`);
process.exit(bad ? 1 : 0);

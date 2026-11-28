/**
 * Catalog plugin: reads the front matter of every page under catalog/ and
 * gives the result to the React components (usePluginData('lumo-catalog')).
 * In dev it re-reads when a page or a taxonomy file changes.
 */
const path = require('path');
const {collect, coverageGaps, visibleEntries, hidePlanned, SITE_DIR} = require('../scripts/lib/catalog.cjs');

module.exports = function catalogPlugin() {
  return {
    name: 'lumo-catalog',

    getPathsToWatch() {
      return [
        path.join(SITE_DIR, 'catalog', '**', '*.{md,mdx}'),
        path.join(SITE_DIR, 'taxonomy', '*.json'),
      ];
    },

    async loadContent() {
      const result = collect();
      if (result.problems.length > 0) {
        const text = result.problems.map((p) => `  - ${p}`).join('\n');
        if (process.env.NODE_ENV === 'production') {
          throw new Error(`The catalog has ${result.problems.length} problem(s):\n${text}`);
        }
        // eslint-disable-next-line no-console
        console.warn(`\n[catalog] ${result.problems.length} problem(s):\n${text}\n`);
      }
      return result;
    },

    async contentLoaded({content, actions}) {
      const entries = visibleEntries(content.entries).map((e) => {
        // `file` and `docId` are build-side fields; the pages do not need them.
        const {file, docId, ...rest} = e;
        return rest;
      });
      actions.setGlobalData({
        entries,
        taxonomy: content.taxonomy,
        gaps: coverageGaps({entries, taxonomy: content.taxonomy}),
        plannedHidden: hidePlanned(),
      });
    },
  };
};

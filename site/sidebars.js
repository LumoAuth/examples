/**
 * Sidebars are generated. Each top-level folder under catalog/ is a section
 * with its own sidebar; the groups and their order come from
 * taxonomy/sections.json, and each page states its group and order in its
 * front matter (catalog.group, catalog.order). Do not list pages here.
 */
const {buildSidebars} = require('./scripts/lib/catalog.cjs');

/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
module.exports = buildSidebars();

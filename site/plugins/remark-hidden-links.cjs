/**
 * Remark plugin for builds that leave planned entries out
 * (CATALOG_HIDE_PLANNED=1). A Markdown link to an entry that is not in the
 * build becomes its plain text, so a visible page never carries a dead link
 * and the broken-link check of the build still protects every other link.
 *
 * With nothing hidden, the plugin does nothing.
 */
function normalize(url) {
  return url.split('#')[0].split('?')[0].replace(/\/+$/, '') || '/';
}

module.exports = function remarkHiddenLinks({hidden = []} = {}) {
  const set = new Set(hidden.map(normalize));
  return function transformer(tree) {
    if (set.size === 0) return;
    const walk = (node) => {
      if (!Array.isArray(node.children)) return;
      const next = [];
      for (const child of node.children) {
        const isHidden =
          child.type === 'link' && typeof child.url === 'string' && child.url.startsWith('/') && set.has(normalize(child.url));
        if (isHidden) next.push(...(child.children ?? []));
        else next.push(child);
      }
      node.children = next;
      node.children.forEach(walk);
    };
    walk(tree);
  };
};

/**
 * A grid of catalog entries.
 *
 *   <CatalogGrid section="recipes" group="AI agents" />
 *   <CatalogGrid type="app" tier="flagship" />
 *   <CatalogGrid filters />            every entry, with the filter bar
 *   <CatalogGrid filters pageSize={12} />   the first 12, then "Show more"
 *
 * Selection props narrow the list (section, type, group, tier, feature,
 * standard, sdk, framework, package). `filters` adds the search field and
 * the drop-downs so a reader can narrow it further. `minWidth` is the
 * smallest width of a card (a CSS length): the grid fits as many columns as
 * that allows, and one column on a phone. `sort="status"` puts ready
 * entries first, then drafts, then planned ones.
 */
import React, {useMemo, useState} from 'react';
import Link from '@docusaurus/Link';
import {useCatalog, TYPE_LABELS, STATUS_LABELS} from './data';
import {StatusBadge} from './EntryHeader';

function matches(entry, sel) {
  const has = (field, value) => !value || entry[field].includes(value);
  const is = (field, value) => !value || entry[field] === value;
  return (
    is('section', sel.section) &&
    is('group', sel.group) &&
    is('tier', sel.tier) &&
    is('status', sel.status) &&
    (!sel.type || [].concat(sel.type).includes(entry.type)) &&
    has('features', sel.feature) &&
    has('standards', sel.standard) &&
    has('sdks', sel.sdk) &&
    has('frameworks', sel.framework) &&
    has('packages', sel.package)
  );
}

export function EntryCard({entry, catalog, showType = false}) {
  const tech = [
    ...entry.frameworks.map((k) => catalog.frameworks[k]?.label ?? k),
    ...entry.sdks.map((k) => catalog.sdks[k]?.label ?? k),
  ];
  const shown = tech.slice(0, 4);
  return (
    <Link className="cat-card" to={entry.permalink}>
      <div className="cat-card__top">
        <span className="cat-card__title">{entry.title}</span>
        {entry.status !== 'ready' && <StatusBadge status={entry.status} />}
      </div>
      <p className="cat-card__text">{entry.description}</p>
      <div className="cat-card__foot">
        {showType && <span className="cat-type">{TYPE_LABELS[entry.type]}</span>}
        {shown.map((label) => (
          <span key={label} className="cat-chip cat-chip--quiet">{label}</span>
        ))}
        {tech.length > shown.length && (
          <span className="cat-chip cat-chip--quiet">+{tech.length - shown.length}</span>
        )}
      </div>
    </Link>
  );
}

function Select({label, value, onChange, options}) {
  return (
    <label className="cat-filter">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All</option>
        {options.map(([key, text]) => (
          <option key={key} value={key}>{text}</option>
        ))}
      </select>
    </label>
  );
}

const STATUS_RANK = {ready: 0, draft: 1, planned: 2};

export default function CatalogGrid({filters = false, limit, pageSize, minWidth, sort, empty, ...selection}) {
  const catalog = useCatalog();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState({type: '', sdk: '', area: '', status: ''});
  const [pages, setPages] = useState(1);
  const set = (key) => (value) => setPicked((p) => ({...p, [key]: value}));

  const base = useMemo(
    () => {
      const list = catalog.listed.filter((e) => !e.isIndex && matches(e, selection));
      // sort="status": what a reader can run today comes first.
      return sort === 'status'
        ? [...list].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status])
        : list;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catalog.listed, sort, JSON.stringify(selection)],
  );

  const areas = useMemo(
    () => [...new Set(catalog.taxonomy.features.map((f) => f.area))],
    [catalog.taxonomy.features],
  );

  const result = useMemo(() => {
    const q = query.trim().toLowerCase();
    return base.filter((e) => {
      if (picked.type && e.type !== picked.type) return false;
      if (picked.sdk && !e.sdks.includes(picked.sdk)) return false;
      if (picked.status && e.status !== picked.status) return false;
      if (picked.area && !e.features.some((k) => catalog.features[k]?.area === picked.area)) return false;
      if (!q) return true;
      const hay = [
        e.title,
        e.description,
        e.group,
        ...e.packages,
        ...e.frameworks,
        ...e.features.map((k) => catalog.features[k]?.label ?? k),
        ...e.standards.map((k) => catalog.standards[k]?.label ?? k),
      ].join(' ').toLowerCase();
      return q.split(/\s+/).every((word) => hay.includes(word));
    });
  }, [base, query, picked, catalog.features, catalog.standards]);

  const cap = limit ?? (pageSize ? pageSize * pages : undefined);
  const shown = cap ? result.slice(0, cap) : result;
  const rest = result.length - shown.length;
  const typesPresent = [...new Set(base.map((e) => e.type))];
  const showType = !selection.type && typesPresent.length > 1;

  return (
    <div className="cat-grid-wrap">
      {filters && (
        <div className="cat-filters">
          <label className="cat-filter cat-filter--search">
            <span>Search</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="passkeys, MCP, RFC 8693…"
            />
          </label>
          {typesPresent.length > 1 && (
            <Select label="Kind" value={picked.type} onChange={set('type')}
              options={typesPresent.map((t) => [t, TYPE_LABELS[t]])} />
          )}
          <Select label="Language" value={picked.sdk} onChange={set('sdk')}
            options={catalog.taxonomy.sdks.map((s) => [s.key, s.label])} />
          <Select label="Area" value={picked.area} onChange={set('area')}
            options={areas.map((a) => [a, a])} />
          <Select label="Status" value={picked.status} onChange={set('status')}
            options={Object.entries(STATUS_LABELS)} />
          <span className="cat-filters__count" aria-live="polite">
            {result.length} of {base.length}
          </span>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="cat-empty">{empty ?? 'No entry matches.'}</p>
      ) : (
        <div className="cat-grid" style={minWidth ? {'--cat-min': minWidth} : undefined}>
          {shown.map((entry) => (
            <EntryCard key={entry.id} entry={entry} catalog={catalog} showType={showType} />
          ))}
        </div>
      )}
      {pageSize && !limit && rest > 0 && (
        <div className="cat-grid__more">
          <button type="button" className="button button--secondary" onClick={() => setPages((n) => n + 1)}>
            Show {Math.min(rest, pageSize)} more
          </button>
          <span>{rest} not shown</span>
        </div>
      )}
    </div>
  );
}

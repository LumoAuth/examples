/**
 * Generated reference tables. Each one joins a taxonomy list (features,
 * standards, packages) with the entries that name its keys, so the tables
 * cannot fall out of step with the pages.
 *
 *   <StandardsTable />      every standard and the entries that show it
 *   <FeatureCoverage />     every product feature and the entries that show it
 *   <PackageTable />        every package and the entries that use it
 *   <CoverageMatrix />      features (rows) by applications (columns)
 *   <CatalogStats />        counts by kind and status
 */
import React from 'react';
import Link from '@docusaurus/Link';
import useBrokenLinks from '@docusaurus/useBrokenLinks';
import {useCatalog, useDocsUrl, registryUrl, TYPE_LABELS, STATUS_LABELS} from './data';

function groupBy(list, key) {
  const groups = new Map();
  for (const item of list) {
    const k = item[key] ?? 'Other';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(item);
  }
  return [...groups.entries()];
}

function EntryLinks({entries, max = 6}) {
  if (entries.length === 0) return <span className="cat-gap">No example yet</span>;
  const order = {app: 0, recipe: 1, starter: 2, component: 3, pattern: 4, 'hosted-page': 5};
  const sorted = [...entries].sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9));
  const shown = sorted.slice(0, max);
  return (
    <span className="cat-entry-links">
      {shown.map((e) => (
        <Link key={e.id} to={e.permalink} className={`cat-entry-link cat-entry-link--${e.status}`}>
          {e.title}
        </Link>
      ))}
      {sorted.length > shown.length && (
        <span className="cat-entry-links__more">and {sorted.length - shown.length} more</span>
      )}
    </span>
  );
}

/** Tells the build that these ids exist: the tables create them at render time. */
function useAnchors(ids) {
  const brokenLinks = useBrokenLinks();
  ids.forEach((id) => brokenLinks.collectAnchor(id));
}

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function StandardsTable() {
  const catalog = useCatalog();
  useAnchors(catalog.taxonomy.standards.flatMap((s) => [s.key, slug(s.area)]));
  return groupBy(catalog.taxonomy.standards, 'area').map(([area, standards]) => (
    <section key={area}>
      <h2 id={slug(area)}>{area}</h2>
      <div className="cat-props cat-props--wide">
        <table>
          <thead>
            <tr>
              <th scope="col">Standard</th>
              <th scope="col">What LumoAuth uses it for</th>
              <th scope="col">Shown in</th>
            </tr>
          </thead>
          <tbody>
            {standards.map((s) => (
              <tr key={s.key} id={s.key}>
                <th scope="row">
                  {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a> : s.label}
                  <div className="cat-sub">{s.title}</div>
                </th>
                <td>{s.use}</td>
                <td><EntryLinks entries={catalog.listed.filter((e) => e.standards.includes(s.key))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  ));
}

export function FeatureCoverage() {
  const catalog = useCatalog();
  const docsUrl = useDocsUrl();
  useAnchors(catalog.taxonomy.features.flatMap((f) => [f.key, slug(f.area)]));
  return groupBy(catalog.taxonomy.features, 'area').map(([area, features]) => (
    <section key={area}>
      <h2 id={slug(area)}>{area}</h2>
      <div className="cat-props cat-props--wide">
        <table>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Shown in</th>
            </tr>
          </thead>
          <tbody>
            {features.map((f) => (
              <tr key={f.key} id={f.key}>
                <th scope="row">
                  {f.label}
                  {f.docs && (
                    <div className="cat-sub">
                      <a href={docsUrl(f.docs)} target="_blank" rel="noopener noreferrer">Docs</a>
                    </div>
                  )}
                </th>
                <td><EntryLinks max={10} entries={catalog.listed.filter((e) => e.features.includes(f.key))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  ));
}

export function PackageTable() {
  const catalog = useCatalog();
  useAnchors(catalog.taxonomy.packages.flatMap((p) => [slug(p.name), slug(p.group)]));
  return groupBy(catalog.taxonomy.packages, 'group').map(([group, packages]) => (
    <section key={group}>
      <h2 id={slug(group)}>{group}</h2>
      <div className="cat-props cat-props--wide">
        <table>
          <thead>
            <tr>
              <th scope="col">Package</th>
              <th scope="col">What it is</th>
              <th scope="col">Used in</th>
            </tr>
          </thead>
          <tbody>
            {packages.map((p) => {
              const url = registryUrl(p);
              return (
                <tr key={p.name} id={slug(p.name)}>
                  <th scope="row">
                    {url ? <a href={url} target="_blank" rel="noopener noreferrer"><code>{p.name}</code></a> : <code>{p.name}</code>}
                    <div className="cat-sub">{p.registryLabel ?? p.registry}</div>
                  </th>
                  <td>{p.summary}</td>
                  <td><EntryLinks max={8} entries={catalog.listed.filter((e) => e.packages.includes(p.name))} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  ));
}

export function CoverageMatrix({type = 'app'}) {
  const catalog = useCatalog();
  const columns = catalog.listed.filter((e) => e.type === type && !e.isIndex);
  if (columns.length === 0) return null;
  return (
    <div className="cat-matrix" role="region" aria-label="Feature coverage by application" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th scope="col" className="cat-matrix__corner">Feature</th>
            {columns.map((e) => (
              <th key={e.id} scope="col" className="cat-matrix__col">
                <Link to={e.permalink}><span>{e.title}</span></Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groupBy(catalog.taxonomy.features, 'area').map(([area, features]) => (
            <React.Fragment key={area}>
              <tr className="cat-matrix__area">
                <th scope="colgroup" colSpan={columns.length + 1}>{area}</th>
              </tr>
              {features.map((f) => (
                <tr key={f.key}>
                  <th scope="row">{f.label}</th>
                  {columns.map((e) => (
                    <td key={e.id}>
                      {e.features.includes(f.key) ? (
                        <span className="cat-dot" role="img" aria-label={`${e.title} shows ${f.label}`} />
                      ) : null}
                    </td>
                  ))}
                </tr>
              ))}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CatalogStats() {
  const catalog = useCatalog();
  const entries = catalog.listed.filter((e) => !e.isIndex);
  const types = Object.keys(TYPE_LABELS).filter((t) => t !== 'guide');
  const statuses = Object.keys(STATUS_LABELS);
  return (
    <div className="cat-props">
      <table>
        <thead>
          <tr>
            <th scope="col">Kind</th>
            {statuses.map((s) => <th key={s} scope="col">{STATUS_LABELS[s]}</th>)}
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {types.map((t) => {
            const ofType = entries.filter((e) => e.type === t);
            if (ofType.length === 0) return null;
            return (
              <tr key={t}>
                <th scope="row">{TYPE_LABELS[t]}</th>
                {statuses.map((s) => <td key={s}>{ofType.filter((e) => e.status === s).length}</td>)}
                <td>{ofType.length}</td>
              </tr>
            );
          })}
          <tr>
            <th scope="row">All</th>
            {statuses.map((s) => <td key={s}>{entries.filter((e) => e.status === s).length}</td>)}
            <td>{entries.length}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Entries that share the most features with the current one. */
export function Related({id, max = 6}) {
  const catalog = useCatalog();
  const current = catalog.entries.find((e) => e.id === id || e.permalink === id);
  if (!current || current.type === 'guide') return null;
  const scored = catalog.listed
    .filter((e) => e.id !== current.id && !e.isIndex)
    .map((e) => {
      const shared = e.features.filter((k) => current.features.includes(k)).length;
      const sharedStd = e.standards.filter((k) => current.standards.includes(k)).length;
      if (shared === 0) return {e, score: 0};
      // The share of the other entry that overlaps with this one. A recipe
      // about one feature of an application then ranks above a second
      // application that happens to share many features.
      const overlap = (shared + sharedStd / 2) / (e.features.length + e.standards.length / 2);
      // A different kind of entry is the more useful neighbour: an
      // application points at the recipes it is built from, and a recipe at
      // the applications that use it.
      const kind = e.type !== current.type ? 0.25 : 0;
      return {e, score: overlap + kind};
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.title.localeCompare(b.e.title))
    .slice(0, max);
  if (scored.length === 0) return null;
  return (
    <section className="cat-related" aria-labelledby="related-entries">
      <h2 id="related-entries">Related</h2>
      <ul>
        {scored.map(({e}) => (
          <li key={e.id}>
            <Link to={e.permalink}>{e.title}</Link>
            <span className="cat-related__kind">{TYPE_LABELS[e.type]}</span>
            <span className="cat-related__text">{e.description}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

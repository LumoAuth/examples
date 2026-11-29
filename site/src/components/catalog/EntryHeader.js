/**
 * The block under the title of every catalog entry: the one-sentence
 * description, and what the entry uses (packages, frameworks, standards,
 * docs pages, source). All of it is read from the page's own front matter,
 * so a page never repeats these facts in its body.
 */
import React from 'react';
import Link from '@docusaurus/Link';
import {useDoc} from '@docusaurus/plugin-content-docs/client';
import {
  useCatalog,
  useDocsUrl,
  sourceUrl,
  registryUrl,
  TYPE_LABELS,
} from './data';

export function Chip({children, href, to, mono = false, title}) {
  const className = `cat-chip${mono ? ' cat-chip--mono' : ''}`;
  if (to) return <Link className={className} to={to} title={title}>{children}</Link>;
  if (href) return <a className={className} href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a>;
  return <span className={className} title={title}>{children}</span>;
}

function asList(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function Row({label, children}) {
  return (
    <div className="cat-meta__row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function EntryHeader() {
  const {frontMatter} = useDoc();
  const catalog = useCatalog();
  const docsUrl = useDocsUrl();
  const c = frontMatter.catalog;
  if (!c) return null;

  const isGuide = c.type === 'guide';
  const packages = asList(c.packages);
  const frameworks = asList(c.frameworks);
  const sdks = asList(c.sdks);
  const standards = asList(c.standards);
  const features = asList(c.features);
  const docs = asList(c.docs);
  const source = sourceUrl(c.source);

  return (
    <div className="cat-entry-header">
      {frontMatter.description && <p className="cat-lead">{frontMatter.description}</p>}
      {!isGuide && (
        <>
          <div className="cat-entry-header__line">
            <span className="cat-type">{TYPE_LABELS[c.type] ?? c.type}</span>
            {source && (
              <a className="cat-entry-header__link" href={source} target="_blank" rel="noopener noreferrer">
                View source
              </a>
            )}
          </div>
          <dl className="cat-meta">
            {packages.length > 0 && (
              <Row label="Packages">
                {packages.map((name) => (
                  <Chip key={name} mono href={registryUrl(catalog.packages[name])}>{name}</Chip>
                ))}
              </Row>
            )}
            {(frameworks.length > 0 || sdks.length > 0) && (
              <Row label="Works with">
                {sdks.map((key) => <Chip key={`sdk-${key}`}>{catalog.sdks[key]?.label ?? key}</Chip>)}
                {frameworks.map((key) => <Chip key={`fw-${key}`}>{catalog.frameworks[key]?.label ?? key}</Chip>)}
              </Row>
            )}
            {c.stack && <Row label="Stack">{c.stack}</Row>}
            {features.length > 0 && (
              <Row label="Shows">
                {features.map((key) => (
                  <Chip key={key} to={`/reference/features#${key}`}>{catalog.features[key]?.label ?? key}</Chip>
                ))}
              </Row>
            )}
            {standards.length > 0 && (
              <Row label="Standards">
                {standards.map((key) => (
                  <Chip key={key} to={`/reference/standards#${key}`} title={catalog.standards[key]?.title}>
                    {catalog.standards[key]?.label ?? key}
                  </Chip>
                ))}
              </Row>
            )}
            {docs.length > 0 && (
              <Row label="Docs">
                {docs.map((path) => (
                  <Chip key={path} mono href={docsUrl(path)}>{path}</Chip>
                ))}
              </Row>
            )}
          </dl>
        </>
      )}
    </div>
  );
}

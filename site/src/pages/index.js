/**
 * Home page of examples.lumoauth.dev. Everything below the hero is read from
 * the catalog: section cards with live counts, the end-to-end agent
 * applications, and the full catalog with its filter bar.
 */
import React from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import {useCatalog} from '@site/src/components/catalog/data';
import CatalogGrid from '@site/src/components/catalog/CatalogGrid';

function SectionCards() {
  const catalog = useCatalog();
  return (
    <div className="cat-sections">
      {catalog.taxonomy.sections
        .filter((s) => s.home !== false)
        .map((s) => {
          const count = catalog.listed.filter((e) => e.section === s.key && !e.isIndex).length;
          if (count === 0) return null;
          return (
            <Link key={s.key} className="cat-section-card" to={`/${s.key}/`}>
              <span className="cat-section-card__count">{count}</span>
              <span className="cat-section-card__title">{s.label}</span>
              <span className="cat-section-card__text">{s.summary}</span>
            </Link>
          );
        })}
    </div>
  );
}

export default function Home() {
  const {siteConfig} = useDocusaurusContext();
  const {docsUrl} = siteConfig.customFields;
  return (
    <Layout
      title="Components, recipes and example applications"
      description="Rendered components, short recipes, starters and complete example applications that show how to add sign-in and authorization for people and for AI agents with LumoAuth.">
      <main className="cat-home">
        <header className="cat-hero">
          <div className="cat-hero__eyebrow">LumoAuth example catalog</div>
          <h1>See it work, then copy the code.</h1>
          <p>
            Components that you can look at before you install them. Recipes that show one
            feature in a few files. Complete applications in which people and AI agents sign
            in, ask for permission and get an answer.
          </p>
          <div className="cat-hero__actions">
            <Link className="button button--primary" to="/apps/">Browse the applications</Link>
            <Link className="button button--secondary" to="/components/">See the components</Link>
          </div>
        </header>

        <SectionCards />

        <h2>Agents, end to end</h2>
        <p className="cat-home__sub">
          Each application gives an agent its own identity, limits what the agent may do,
          asks a person before a risky action, and records the result.
        </p>
        <CatalogGrid type="app" tier="flagship" minWidth="20rem" />
        <p className="cat-home__more">
          <Link to="/apps/">All applications</Link>
        </p>

        <h2>Find an example</h2>
        <p className="cat-home__sub">
          Search by feature, package or standard. Each entry also links to its page on{' '}
          <a href={docsUrl}>docs.lumoauth.dev</a>.
        </p>
        <CatalogGrid filters pageSize={12} sort="status" />
      </main>
    </Layout>
  );
}

/**
 * Read access to the catalog for React components. The data comes from the
 * catalog plugin (plugins/catalog-plugin.cjs), which reads the front matter
 * of every page under catalog/.
 */
import {usePluginData} from '@docusaurus/useGlobalData';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import sources from '@site/taxonomy/sources.json';

export const TYPE_LABELS = {
  guide: 'Guide',
  component: 'Component',
  pattern: 'Pattern',
  'hosted-page': 'Hosted page',
  recipe: 'Recipe',
  starter: 'Starter',
  app: 'Application',
};

export const STATUS_LABELS = {
  ready: 'Ready',
  draft: 'Draft',
  planned: 'Planned',
};

export const STATUS_HELP = {
  ready: 'The code on this page runs as written.',
  draft: 'The code exists, and not all of it has been run for this page yet. The page says what was checked.',
  planned: 'Not built yet. This page is the specification for the example.',
};

export function useCatalog() {
  const data = usePluginData('lumo-catalog');
  const byKey = (list, key = 'key') => Object.fromEntries(list.map((item) => [item[key], item]));
  return {
    ...data,
    listed: data.entries.filter((e) => e.type !== 'guide'),
    features: byKey(data.taxonomy.features),
    standards: byKey(data.taxonomy.standards),
    packages: byKey(data.taxonomy.packages, 'name'),
    sdks: byKey(data.taxonomy.sdks),
    frameworks: byKey(data.taxonomy.frameworks),
    sections: byKey(data.taxonomy.sections),
  };
}

export function useDocsUrl() {
  const {siteConfig} = useDocusaurusContext();
  const base = siteConfig.customFields.docsUrl;
  return (path) => (/^https?:/.test(path) ? path : `${base}/${String(path).replace(/^\//, '')}`);
}

/**
 * catalog.source is a path inside the LumoAuth repositories, for example
 * "sdk-js/packages/react/src/components/SignIn.tsx". The first segment
 * selects the repository in taxonomy/sources.json. A repository that is not
 * public has no URL there, and then no link is shown.
 */
export function sourceUrl(source) {
  if (!source) return null;
  if (/^https?:/.test(source)) return source;
  const [repo, ...rest] = source.split('/');
  const base = sources[repo];
  if (!base) return null;
  return rest.length ? `${base}/${rest.join('/')}` : base.replace(/\/tree\/[^/]+$/, '');
}

export function registryUrl(pkg) {
  if (!pkg) return null;
  switch (pkg.registry) {
    case 'npm':
      return `https://www.npmjs.com/package/${pkg.name}`;
    case 'pypi':
      return `https://pypi.org/project/${pkg.name}/`;
    case 'go':
      return `https://pkg.go.dev/${pkg.name}`;
    case 'packagist':
      return `https://packagist.org/packages/${pkg.name}`;
    case 'maven':
      return `https://central.sonatype.com/artifact/${pkg.name.replace(':', '/')}`;
    case 'nuget':
      return `https://www.nuget.org/packages/${pkg.name}`;
    default:
      return pkg.url ?? null;
  }
}

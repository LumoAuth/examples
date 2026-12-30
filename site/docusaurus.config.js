// @ts-check
/**
 * examples.lumoauth.dev: the example catalog.
 *
 * Same Docusaurus version, theme tokens and conventions as ../../docs
 * (docs.lumoauth.dev). The content model is different: every page under
 * catalog/ is a catalog entry that describes itself in its front matter, and
 * the sidebars, the grids and the coverage reports are generated from that
 * (scripts/lib/catalog.cjs, plugins/catalog-plugin.cjs, ../AUTHORING.md).
 */
const fs = require('fs');
const path = require('path');
const {collect, hidePlanned, buildSidebars, loadTaxonomy} = require('./scripts/lib/catalog.cjs');

// The agent UI patterns live in ../registry and are written for a reader's
// project: they import shadcn/ui from "@/components/ui/..." and the helper
// from "@/lib/utils". These aliases point those imports at the site's own
// copies, and one pattern at another, so that the previews can render.
const REGISTRY_DIR = path.resolve(__dirname, '..', 'registry');
const patternNames = fs.existsSync(REGISTRY_DIR)
  ? fs.readdirSync(REGISTRY_DIR).filter((n) => fs.existsSync(path.join(REGISTRY_DIR, n, 'item.json')))
  : [];

function patternAliases() {
  return {
    name: 'lumo-pattern-aliases',
    configureWebpack() {
      return {
        resolve: {
          alias: {
            '@registry': REGISTRY_DIR,
            '@/components/ui': path.resolve(__dirname, 'src', 'registry-ui'),
            '@/lib/utils$': path.resolve(__dirname, 'src', 'registry-lib', 'utils.ts'),
            ...Object.fromEntries(
              patternNames.map((n) => [`@/components/${n}$`, path.join(REGISTRY_DIR, n, `${n}.tsx`)]),
            ),
          },
        },
      };
    },
  };
}

const DOCS_URL = 'https://docs.lumoauth.dev';
const APP_URL = 'https://app.lumoauth.dev';

// CATALOG_HIDE_PLANNED=1 leaves every planned entry out of the build: the
// page is not generated, and no sidebar, grid or matrix lists it.
const plannedEntries = hidePlanned() ? collect().entries.filter((e) => e.status === 'planned') : [];
const excludedPlanned = plannedEntries.map((e) => e.file.replace(/^catalog\//, ''));
// A link from a visible page to a hidden entry becomes plain text.
const hiddenPermalinks = plannedEntries.map((e) => e.permalink);

const sidebars = buildSidebars();
const navbarSections = loadTaxonomy()
  .sections.filter((s) => sidebars[s.key])
  .map((s) => ({
    type: 'docSidebar',
    sidebarId: s.key,
    position: 'left',
    label: s.label,
  }));

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'LumoAuth Examples',
  tagline: 'Components, recipes and example applications for apps and AI agents',

  favicon: 'img/lumoauth-favicon.svg',
  url: 'https://examples.lumoauth.dev',
  baseUrl: '/',

  organizationName: 'lumoauth',
  projectName: 'examples',

  onBrokenLinks: 'throw',
  onBrokenAnchors: 'warn',

  clientModules: [require.resolve('./src/clientModules/clipboardPolyfill.js')],

  customFields: {
    docsUrl: DOCS_URL,
    appUrl: APP_URL,
    social: [
      {network: 'x', label: 'X', href: 'https://x.com/lumoauth'},
      {network: 'github', label: 'GitHub', href: 'https://github.com/LumoAuth'},
      {network: 'discord', label: 'Discord', href: 'https://discord.gg/XK54RVtdJM'},
    ],
  },

  markdown: {
    mermaid: true,
    parseFrontMatter: async (params) => {
      const result = await params.defaultParseFrontMatter(params);
      if (result.frontMatter?.catalog && typeof result.frontMatter.catalog === 'object') {
        const {status, ...catalog} = result.frontMatter.catalog;
        result.frontMatter.catalog = catalog;
      }
      return result;
    },
    hooks: {
      onBrokenMarkdownLinks: 'throw',
    },
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          path: 'catalog',
          routeBasePath: '/',
          sidebarPath: './sidebars.js',
          exclude: ['**/_*.{js,jsx,ts,tsx,md,mdx}', '**/_*/**', ...excludedPlanned],
          remarkPlugins: [
            [require('@docusaurus/remark-plugin-npm2yarn'), {sync: true, converters: ['pnpm', 'yarn', 'bun']}],
            [require('./plugins/remark-hidden-links.cjs'), {hidden: hiddenPermalinks}],
          ],
        },
        blog: false,
        theme: {
          customCss: ['./src/css/custom.css', './src/css/catalog.css'],
        },
      }),
    ],
  ],

  themes: [
    '@docusaurus/theme-mermaid',
    [
      // Search that needs no account: the index is built with the site.
      require.resolve('@easyops-cn/docusaurus-search-local'),
      {
        hashed: true,
        indexBlog: false,
        docsRouteBasePath: '/',
        docsDir: 'catalog',
        highlightSearchTermsOnTargetPage: false,
        searchBarShortcutHint: true,
      },
    ],
  ],

  plugins: [require.resolve('./plugins/catalog-plugin.cjs'), patternAliases],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      colorMode: {
        defaultMode: 'light',
        disableSwitch: false,
        respectPrefersColorScheme: true,
      },
      navbar: {
        title: 'Examples',
        logo: {
          alt: 'LumoAuth',
          src: 'img/lumoauth-logo-horizontal.svg',
          srcDark: 'img/lumoauth-logo-horizontal-reversed.svg',
        },
        items: [
          ...navbarSections,
          {href: DOCS_URL, position: 'right', label: 'Docs'},
          {
            href: APP_URL,
            position: 'right',
            label: 'Dashboard',
            className: 'navbar-dashboard-link',
          },
        ],
      },
      footer: {
        style: 'light',
        links: [
          {
            title: 'Catalog',
            items: navbarSections.map((s) => ({label: s.label, to: `/${s.sidebarId}/`})),
          },
          {
            title: 'Learn',
            items: [
              {label: 'Documentation', href: DOCS_URL},
              {label: 'SDKs and libraries', href: `${DOCS_URL}/developer/sdks`},
              {label: 'Standards reference', href: `${DOCS_URL}/reference/standards`},
            ],
          },
          {
            title: 'Product',
            items: [
              {label: 'Dashboard', href: APP_URL},
              {label: 'Agent demo', href: `${APP_URL}/demo/agents`},
              {label: 'GitHub', href: 'https://github.com/LumoAuth'},
              {label: 'Discord', href: 'https://discord.gg/XK54RVtdJM'},
            ],
          },
        ],
        copyright: `© ${new Date().getFullYear()} LumoAuth LLC. All rights reserved.`,
      },
      prism: {
        theme: require('./src/prism/lumoDark'),
        darkTheme: require('./src/prism/lumoDark'),
        additionalLanguages: ['bash', 'json', 'python', 'php', 'java', 'csharp', 'go', 'yaml', 'toml', 'http', 'docker', 'ini'],
      },
      mermaid: {
        options: {
          fontFamily: 'Geist, Inter, sans-serif',
        },
      },
    }),
};

module.exports = config;

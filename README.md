# LumoAuth examples

The example catalog for LumoAuth, published at **https://examples.lumoauth.dev**.

It has two halves:

- `site/` is the website: rendered components with their reference, recipes, starters and the pages of the example applications.
- `apps/`, `recipes/`, `starters/` and `registry/` hold the code that those pages describe.

The whole catalog on one page, for review: [OUTLINE.md](OUTLINE.md).

## What is in the catalog

| Section | What an entry is | Entries |
|---|---|---|
| **Components** | A UI part that an SDK gives you, running on the page, with its code, props and theme variables. Also agent UI patterns to copy, and the hosted pages. | 40 |
| **Recipes** | One feature in a few files, in each SDK that supports it. | 133 |
| **Starters** | A new project with LumoAuth already connected, for one framework. | 21 |
| **Applications** | A complete product that you clone and run: people, agents and rules. | 20 |
| **Coverage** | Generated tables: every feature, standard and package with the entries that show it. | |

Every entry has a status:

| Status | Meaning |
|---|---|
| `ready` | The page is complete and its code runs as written. |
| `draft` | The code is in this repository, and not all of it has been run against an organization yet. The page says what was checked. |
| `planned` | Not built. The page is the specification for the example. |

The Components section is `ready`: the SDK components, the agent UI patterns and the hosted pages. Every recipe has its code in [`recipes/`](recipes/): 95 are `ready`, and 38 are `draft` because some of their code needs something that the test setup did not have, such as a cloud account, a model API key, a Kubernetes cluster or a public address. Every starter has its code in [`starters/`](starters/) and every application has its code in [`apps/`](apps/): all 21 starters and all 20 applications are built and checked locally (`draft`) until each one runs top to bottom against a new organization.

## Run the site

```bash
cd site
npm install
npm start          # http://localhost:3200
```

| Command | What it does |
|---|---|
| `npm start` | Dev server. It reads the catalog again when a page or a taxonomy file changes. |
| `npm run check` | Validates every page, starter, recipe and application, and prints the coverage. With a checkout of the docs repository next to this one, it also checks that every docs link is a real page. Exit code 1 on a problem. |
| `npm run build` | `check`, then the static site in `site/build/`. |
| `npm run patterns` | Builds the agent UI patterns: the style sheet of their previews and the shadcn registry files in `static/r/`. |
| `npm run recipes` | Builds the generated data for the recipe pages from `recipes/`. |
| `npm run starters` | Builds the generated data for the starter pages from `starters/`. |
| `npm run apps` | Builds the generated data for the application pages from `apps/`. |
| `npm run typecheck` | Checks the patterns with TypeScript. |
| `npm run outline` | Writes `OUTLINE.md` from the pages. |
| `npm run capture` | Takes the screenshots of the hosted pages from a development server with the demo dataset. See [AUTHORING.md](AUTHORING.md#hosted-page). |
| `npm run new -- <type> <path> "<Title>"` | Creates a page from a template. |
| `CATALOG_HIDE_PLANNED=1 npm run build` | Builds without the planned entries: no page, no card, no row. |

The site is static. Publish the content of `site/build/`.

## How the catalog works

Each page under `site/catalog/` describes itself in its front matter: type, status, packages, features, standards, docs pages, source. Everything else is generated from that:

- the sidebars and the navigation (`site/sidebars.js`),
- the header of each page, and its "Related" list,
- the grids, the search filters and the home page,
- the coverage tables and `OUTLINE.md`.

`site/taxonomy/` holds the lists that the pages refer to. `features.json` is the list of what LumoAuth does, and `npm run check` reports every feature, standard and package that no entry shows. That report is how the catalog stays complete: add a feature to the taxonomy, and the check asks for an example.

[AUTHORING.md](AUTHORING.md) has the schema, the page anatomy for each type, and the writing rules.

## Layout

```
examples/
├── README.md            this file
├── AUTHORING.md         how to add and write entries
├── OUTLINE.md           generated: the whole catalog on one page
├── site/                the website (Docusaurus, same theme as docs.lumoauth.dev)
│   ├── catalog/         the pages: components/ recipes/ starters/ apps/ reference/
│   ├── taxonomy/        features, standards, packages, frameworks, sections
│   ├── templates/       one page template for each entry type
│   ├── src/previews/    the demo files that component pages render
│   ├── static/img/hosted/   screenshots of the hosted pages, and their manifest
│   ├── src/components/catalog/   preview frame, grids, tables, entry header
│   ├── plugins/         the catalog plugin
│   └── scripts/         check, outline, new entry
├── apps/                source of the applications, one folder each
├── recipes/             source of the recipes, one folder each
├── starters/            source of the starters, one folder each
└── registry/            the agent UI patterns: the source of a shadcn registry
```

## Agent UI patterns

The 17 patterns in `registry/` are written for a reader's project: React, Tailwind and shadcn/ui. A reader installs one with `npx shadcn@latest add https://examples.lumoauth.dev/r/<name>.json`. The site renders each pattern in a shadow root with its own style sheet, so the previews look as they will in a new shadcn/ui project. [registry/README.md](registry/README.md) has the rules.

## Rendered components

A component page runs the real component from the published `@lumoauth/react` package. The preview frame gives it a real `LumoAuthProvider` and answers its requests from sample data in the browser, so no page needs a LumoAuth organization and no request leaves the page. `site/src/components/catalog/PreviewAuth.js` explains how.

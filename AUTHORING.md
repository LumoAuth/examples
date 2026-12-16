# Authoring guide

How to add an entry to the catalog, what each kind of page contains, and how to write it.

## Add an entry

```bash
cd site
npm run new -- recipe recipes/approvals/teams "Approve in Microsoft Teams" --group Approvals
```

The command copies `site/templates/<type>.mdx` to `site/catalog/<path>.mdx`. Then:

1. Fill in the front matter. `npm run check` tells you what is wrong or missing.
2. Write the page. Start from the anatomy of its type, below.
3. Put the code in `apps/`, `recipes/`, `starters/` or `registry/`, and set `catalog.source`.
4. Change `status` when the code runs: see [Status](#status).
5. Run `npm run outline` so that `OUTLINE.md` matches.

You never edit a sidebar, an index page or a coverage table. They are generated.

## Front matter

```yaml
---
title: Ask the person on their phone      # the page title and the card title
sidebar_label: Push approval              # optional, when the title is long
description: Before a risky action, …     # ONE sentence: the lead of the page and the card text
catalog:
  type: recipe            # guide | component | pattern | hosted-page | recipe | starter | app
  status: draft           # ready | draft | planned
  group: Approvals        # a group of this section, from taxonomy/sections.json
  order: 30               # place inside the group
  tier: flagship          # apps only: shows the app on the home page
  stack: "Next.js app, FastAPI service"            # apps only: one line
  packages: ['@lumoauth/agent', 'lumoauth']        # names from taxonomy/packages.json
  sdks: [js, python]                               # keys from taxonomy/sdks.json
  frameworks: [langgraph]                          # keys from taxonomy/frameworks.json
  features: [push-approval, delegation]            # keys from taxonomy/features.json
  standards: [rfc9396]                             # keys from taxonomy/standards.json
  docs: [agents/push-approval]                     # paths on docs.lumoauth.dev
  source: recipes/approvals/push-approval          # where the code is
  related: false                                   # optional: no "Related" list
---
```

Rules that the check enforces:

- Every page has `title`, `description` and a `catalog` block with a valid `type`.
- Every page except a section index has a `group` that its section lists.
- Every key in `packages`, `sdks`, `frameworks`, `features` and `standards` exists in `site/taxonomy/`.
- A `ready` entry has a `source`. A hosted page is the exception: it has screenshots, not code.

`features` is the field that matters most. It decides where the entry appears in the coverage tables, what the filters find, and which entries are "Related". List what the entry really demonstrates, not everything that it touches.

`source` is a path inside the LumoAuth repositories. Its first segment selects the repository in `taxonomy/sources.json`: `examples/...` for this repository, `sdk-js/...`, `mcp-fastmcp/...` and so on. A repository with no public address there gets no "View source" link.

`docs` paths must exist on docs.lumoauth.dev. The page header links to them, so a wrong path is a broken link on the public site.

## Status

`status` (and the `checked` / `checkNote` fields in `recipe.json`, `starter.json` and `app.json`) is internal to this repository: `npm run check`, `OUTLINE.md` and `CATALOG_HIDE_PLANNED=1` read it, and it is stripped from the compiled website.

| Status | Use it when | The page |
|---|---|---|
| `planned` | Nothing is built. | Is the specification: what the example shows, what it needs, which calls it uses. |
| `draft` | The code exists, and not all of it has been run for the page. For a recipe: the code is in `recipes/`, and at least one language has `checked` other than `run`. | Is complete in its text. It says what was checked and what was not. An older draft is still an outline, with a section "Where the code is today". |
| `ready` | The code is in this repository (or in a published package, for components), and someone ran the page from top to bottom against a new organization. | Is complete. Every command and every snippet works as written. |

Do not mark an entry `ready` from reading the code. Run it.

`CATALOG_HIDE_PLANNED=1` builds the site without planned entries. Their pages, cards and table rows are left out.

## The taxonomy

`site/taxonomy/` is the list of what the catalog must cover.

| File | Holds | Add to it when |
|---|---|---|
| `features.json` | Product features, grouped by area, each with its docs page. | LumoAuth gains a feature. The check then reports it as a gap until an entry shows it. |
| `standards.json` | RFCs and specifications, with what LumoAuth uses each for. | The standards reference of the docs gains a row. |
| `packages.json` | Every package that a reader can install. | A package is published. Not before. |
| `frameworks.json` | Frameworks and platforms that entries are built with. | An entry needs one that is missing. |
| `sdks.json` | Languages. | A new SDK language is released. |
| `sections.json` | The sections, their groups and the order of the groups. | You add or reorder a group. |
| `sources.json` | The public address of each repository. | A repository becomes public. |

## Page anatomy

### Component

A UI part that an SDK exports.

1. **Preview**: the component running, with its code. See [Previews](#previews).
2. **Installation**: the install command, with the package-manager tabs (```` ```bash npm2yarn ````).
3. **Usage**: the smallest correct use, with a file name.
4. **Examples**: one heading for each variant, each with its own preview.
5. **Props**: a `<PropsTable>`. Names, types and defaults copied from the source of the SDK.
6. Notes on behaviour that surprises: what the component renders when nobody is signed in, what it does not protect.

### Pattern

A larger piece of UI for agent applications. A reader copies it into their project with the shadcn CLI. The source is a folder in `registry/`, and [registry/README.md](registry/README.md) has its layout and its rules.

1. **Preview**: `<PatternPreview name="…" />`, the default export of the pattern's `demo.tsx`. 2. **What it is**: two or three sentences. 3. **Installation**: `<PatternInstall name="…" />`, which shows the CLI command and the manual steps. 4. **Usage**: the smallest correct use in a reader's app. 5. **Where the data comes from**: each call, with the fields. 6. **States**: `<PatternPreview name="…" story="States" />`, and one line for each state. 7. **Props**, and the data types below them.

Rules for the page:

- The usage example passes data and callbacks. The call to LumoAuth is in the reader's API route, and the page says so.
- Name a call only when you checked it in the source of the SDK or of the server.
- A pattern is `ready` when `npm run typecheck` passes, every preview renders in light and dark, and it was installed into a new shadcn/ui project and built there.

### Hosted page

A page that LumoAuth serves. The site cannot render it, so the entry shows screenshots with `<HostedPreview entry="…" />`.

1. **Screenshots**: each state of the page, in light and dark, on a desktop and a phone, with the default look and with the branding of a sample organization. 2. **What the page does**. 3. **What you can change**: a table, each row with its docs page. 4. **When a person sees it**, with the address of the page. 5. **Limits**.

The pictures come from `site/scripts/capture-hosted.mjs`. It drives a development server that has the demo dataset, and writes `site/static/img/hosted/<entry>/` and `manifest.json`. `<HostedPreview>` offers only the combinations that the manifest lists, so a page never shows a broken image.

```bash
cd site
node scripts/capture-hosted.mjs --list        # the shot list
node scripts/capture-hosted.mjs sign-in mfa   # take the shots of some entries
node scripts/capture-hosted.mjs               # take them all
```

To add a view, add a line to the `VIEWS` list of the script: the entry, a key, a label, the looks, the sizes, and a function that brings the page to that state. A state that needs several steps, such as an approval, is a function in `STORIES`. An email is an entry in `EMAILS`.

These variables change where the script works: `LUMO_BASE_URL` (the server), `LUMO_MAIL_URL` (the mail catcher), `LUMO_CLIENT_URL` (the page of an outside client), `LUMO_EMAIL_LOGO` and `LUMO_OUT_DIR`. A full run signs in with wrong passwords on purpose, so the server pauses sign-ins from your address for 30 minutes after it.

Rules for the pictures:

- Demo data only. The default look is the demo organization with no branding, and "Branded" is the fictional customer Northwind Labs.
- The cookie banner and the developer toolbar are removed before each shot.
- A hosted-page entry needs no `catalog.source`. It is `ready` when its pictures are current and its text was checked against the docs.
- Take the pictures again after a change to the hosted pages. The script reports a view that it could not reach.

### Recipe

One feature, a few files.

The code of a recipe is a folder in `recipes/`, at the same path as the page. [`recipes/README.md`](recipes/README.md) describes the folder, `recipe.json` and the rules for the code. `recipes/authorization/check-a-permission` and its page are the model.

The page imports the data of its folder and has these sections:

```mdx
import recipe from '@site/src/generated/recipes/authorization/check-a-permission.json';

## What it shows          the steps in order, four or five
## Before you start      what must exist in LumoAuth and on the reader's side
<RecipeSetup recipe={recipe} />     the variables, and the setup script
## Code
<RecipeCode recipe={recipe} />      one tab for each language: the files, the command, how far it was checked
## Check the result
<RecipeOutput recipe={recipe} />    what the programs print
## Limits                what the feature does not do
```

Write no code block for the recipe's own code on the page: the components show the files. A short block is fine for something that is not a file of the recipe, for example one line of settings.

A recipe with no code is a walk through the portal. Its `recipe.json` has an empty `languages` list and a `steps` value, and the page shows `<RecipeSteps recipe={recipe} />` after the steps.

A planned recipe page has a table "Calls that the code uses" in place of the code.

### Starter

A new project for one framework. The code lives in `starters/<slug>/` with a `starter.json` manifest (see [`starters/README.md`](starters/README.md)). `site/scripts/build-starters.mjs` reads each folder and writes `site/src/generated/starters/<slug>.json`, which the page imports.

1. **What you get**. 2. **Create it**: one command where one exists. 3. **Settings**: `<StarterEnv starter={starter} />`. 4. **Files**: `<StarterFiles starter={starter} />`. 5. **Next steps**: the recipes that a reader usually needs next.

### Application

A complete product. The code lives in `apps/<slug>/` with an `app.json` manifest (see [`apps/README.md`](apps/README.md)). `site/scripts/build-apps.mjs` reads each folder and writes `site/src/generated/apps/<slug>.json`, which the page imports.

1. **Scenario**: a short story, with no feature names. 2. **People and agents**: who they are and what identity each has in LumoAuth. 3. **Flows**: what happens and what LumoAuth does. 4. **Architecture**: a Mermaid diagram. 5. **Parts**. 6. **What the seed script creates**. 7. **Settings**: `<AppEnv app={app} />`. 8. **Code**: `<AppCode app={app} />`. 9. **Run it**: `<AppRun app={app} />`. 10. **Walkthrough**. 11. **Before you run it**: limits and plan features.

Rules for every application:

- **A product first.** A believable business, with LumoAuth features where that business needs them.
- **One file of settings.** A `.env` file. The first screen names a missing value and links to the portal page that creates it.
- **A seed script.** `npm run seed` creates every application, agent, role and policy through the Admin API. Running it twice changes nothing.
- **It explains itself.** A "How this works" panel shows the requests, the decoded tokens and the docs page of each step.
- **It runs in a sandbox organization**, so a visitor can try it without touching a real one.
- **Fictional names only.** Northwind Labs, Acme, example.com. Never a real customer.

## Previews

A preview is a normal React file in `site/src/previews/`. The page imports it twice: once to render it, once as text.

```mdx
import Demo from '@site/src/previews/user-button';
import DemoSource from '!!raw-loader!@site/src/previews/user-button';

<ComponentPreview code={DemoSource} auth="signed-in" minHeight={320}>
  <Demo />
</ComponentPreview>
```

| Prop | Use |
|---|---|
| `code` | The text for the Code tab. |
| `auth` | `"signed-out"` or `"signed-in"`: wraps the demo in a real provider that answers from sample data. Leave it out when the demo needs no provider. |
| `authStrategy` | `"pkce"` (default) or `"password"`, for the provider. |
| `align` | `center` (default), `start` or `stretch`. |
| `minHeight` | Height of the frame in pixels. Give a menu room to open. |
| `title` | A label in the bar, when a page shows the same demo in two states. |

Write the demo file as a reader would write it: imports from the published package, no import from this site. The sample person is Maya Chen, who holds `documents.read`, `documents.edit` and `reports.view`, is a viewer and an editor of every object, and may `read` under attribute policies (`PreviewAuth.js`). Name those on the page when a preview depends on them.

## Other components for pages

All are available in every page without an import.

| Component | Use |
|---|---|
| `<PropsTable rows={[…]} kind="prop" />` | A reference table. `kind`: `prop`, `option`, `return`, `argument`, `variable`, `env`. |
| `<CatalogGrid section group type tier feature standard sdk framework package filters pageSize sort />` | A grid of entries. |
| `<PatternPreview name story minHeight />`, `<PatternInstall name />` | The preview of an agent UI pattern, and its install block. |
| `<StarterEnv starter />`, `<StarterFiles starter />` | The settings table, `.env.example` and interactive file viewer of a starter. |
| `<AppEnv app />`, `<AppCode app />`, `<AppRun app />` | The settings table, tabbed part explorer and run instructions of an application. |
| `<HostedPreview entry views />` | The screenshots of a hosted page, with switches for the state, the look and the size. |
| `<ScreenshotPreview src srcDark alt caption />` | One screenshot in the preview frame. |
| `<Tabs groupId="lang">` / `<TabItem>` | Language tabs. |
| `<FeatureCoverage />`, `<StandardsTable />`, `<PackageTable />`, `<CoverageMatrix />`, `<CatalogStats />` | The generated reference tables. |

To link to another entry, use a normal link: `[Decide for each tool](/recipes/mcp-servers/per-tool-authorization)`. The build fails on a link to a page that does not exist.

## Writing rules

The catalog follows the house style in `../writing-style/STYLE.md`, the same as the docs and the website.

- **Plain words, specific claims.** "A token that is valid for 15 minutes", not "short-lived, secure tokens".
- **Write "that"** in relative clauses: "the token that the agent holds".
- **No stack of three nouns.** "The policy for each tool", not "per-tool authorization policy".
- **12 to 22 words** in a sentence. One idea in each.
- **No noun used as a verb**: require approval for (not gate), show (not surface), release (not ship).
- **Organization**, never tenant.
- **Never claim what the product does not do.** When a feature has a limit, the entry says so under "Limits".
- **Hosted only.** No server settings, no console commands, no "ask an operator".
- **Plans.** Do not state which plan has a feature. Where an example needs a feature that plans do not all include, say "Check that your plan includes … in the plans matrix" and link to it.
- **Names come from the source.** Copy every function, prop, option and variable from the SDK, not from memory. Do not name an SDK version in prose.
- **Only published packages.** An entry may use a package after it is on its registry.

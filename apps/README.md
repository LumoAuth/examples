# Applications

The source of all 20 example applications. One folder for each application, with the same name as its page: `apps/havendesk/` is described by `site/catalog/apps/havendesk.mdx`.

Each application page shows the real files from its folder. `site/scripts/build-apps.mjs` reads `app.json` in every folder and writes `site/src/generated/apps/<slug>.json`, which the page imports into `<AppEnv>`, `<AppCode>` and `<AppRun>`.

## What every application folder holds

```
apps/<name>/
├── app.json           manifest for the site: parts, files, env variables, commands, check state
├── README.md          how to run it: the same steps as "Run it" on its page
├── .env.example       every setting, with a comment for each
├── package.json       root scripts: `npm run seed`, `npm run dev`, `npm run test:e2e`
├── compose.yaml       the application and the sample services that it needs
├── seed/              the seed script: creates the LumoAuth resources through the Admin API
├── <part>/            one folder for each part: web/, api/, agent/, mcp/
└── e2e/               a walkthrough test (`node e2e/walkthrough.mjs --check` for offline checks)
```

## Rules

- `npm run seed` creates every application, agent, role and policy. Running it twice changes nothing.
- The first screen names a missing setting and links to the portal page that creates it.
- A "How this works" panel shows the requests, the decoded tokens and the docs page of each step.
- It runs against a sandbox organization.
- Names are fictional: Northwind Labs, Acme, Globex, Contoso, `example.com`.
- Dependencies are the published LumoAuth packages, never a path to a sibling repository.

When an application runs top to bottom from a clean clone against a new organization, update `checked` in `app.json` to `"run"` and change its page status to `ready`. See [AUTHORING.md](../AUTHORING.md#status).

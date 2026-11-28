# Applications

The source of the example applications. One folder for each application, with the same name as its page: `apps/havendesk/` is described by `site/catalog/apps/havendesk.mdx`.

No application is in this folder yet. Each page under `site/catalog/apps/` is the specification for one, and [OUTLINE.md](../OUTLINE.md) lists them all.

## What every application folder holds

```
apps/<name>/
├── README.md          how to run it: the same steps as "Run it" on its page
├── .env.example       every setting, with a comment for each
├── compose.yaml       the application and the sample services that it needs
├── seed/              the seed script: creates the LumoAuth resources through the Admin API
├── <part>/            one folder for each part: web/, api/, agent/, mcp/
└── e2e/               a test that runs the walkthrough of the page
```

## Rules

- `npm run seed` creates every application, agent, role and policy. Running it twice changes nothing.
- The first screen names a missing setting and links to the portal page that creates it.
- A "How this works" panel shows the requests, the decoded tokens and the docs page of each step.
- It runs against a sandbox organization.
- Names are fictional: Northwind Labs, Acme, example.com.
- Dependencies are the published LumoAuth packages, never a path to a sibling repository.

When an application runs from a clean clone against a new organization, set `catalog.source: examples/apps/<name>` on its page and change its status. See [AUTHORING.md](../AUTHORING.md#status).

# Starters

The source of all 28 starters. One folder for each starter: `starters/nextjs/` is described by `site/catalog/starters/nextjs.mdx`.

Each starter page shows the real files from its folder. `site/scripts/build-starters.mjs` reads `starter.json` in every folder and writes `site/src/generated/starters/<slug>.json`, which the page imports into `<StarterEnv>` and `<StarterFiles>`.

`lumo init` scaffolds the Next.js, Express, FastAPI and Go starters, and `create-lumo-agent` scaffolds the Next.js agent starter. Their folders here hold the same project structure so that readers can browse or clone every starter in one place.

## What every starter folder holds

```
starters/<slug>/
├── starter.json       manifest for the site: files, env variables, commands, check state
├── README.md          how to create, configure and run the starter
├── .env.example       every setting, with a comment for each (when settings are needed)
└── <project files>    the smallest complete project for the framework
```

## Rules

- The smallest complete project: sign-in or agent identity works after you fill in the required settings.
- No sample business data and no styling beyond what the framework creates.
- Dependencies are the published LumoAuth packages, never a path to a sibling repository.
- Fictional names only (`acme-corp`, `example.com`, `https://app.lumoauth.dev`).
- A starter and the command that creates it give the same files, apart from the differences that its page lists.

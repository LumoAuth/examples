# Registry

The agent UI patterns: the approval request, the approvals inbox, the tool call with its decision, and the other entries under "Agent patterns" on the site.

A pattern is copied into the reader's project, not installed as a package, so the reader can change it. The folder is the source of a [shadcn registry](https://ui.shadcn.com/docs/registry). The site serves one JSON file for each pattern under `/r/`, and a reader adds a pattern with the shadcn CLI:

```bash
npx shadcn@latest add https://examples.lumoauth.dev/r/approval-request.json
```

## Layout

```
registry/<name>/
├── item.json     title, description, npm packages, shadcn/ui components, other patterns
├── <name>.tsx    the component that a reader copies
└── demo.tsx      the previews: the default export, and `States`
```

`item.json`:

```json
{
  "title": "Approval request",
  "description": "One sentence. The same as the description of the page.",
  "dependencies": ["lucide-react"],
  "registryDependencies": ["badge", "button", "card"]
}
```

`registryDependencies` lists the shadcn/ui components that the file imports, and the names of other patterns that it uses. The build fails when the list and the imports differ.

## Commands

Run them in `site/`.

| Command | What it does |
|---|---|
| `npm run patterns` | Compiles the style sheet of the previews, and writes the registry files (`static/r/`) and the list that the site reads. `npm start` and `npm run build` run it first. |
| `npm run typecheck` | Checks every pattern and demo with TypeScript, in strict mode. `npm run build` runs it. |

## Rules for a pattern

**One file, plain props.** A pattern takes data and callbacks. It never calls LumoAuth itself: a secret must not reach the browser, so the reader's API route makes the call. Where LumoAuth has a known answer for the data, the file exports a function that maps it: `fromJitRequest`, `fromAskResult`, `fromAgentConnection`, `fromDeviceAuthorization`, `fromProtectedResourceMetadata`.

**Imports as in a reader's project.** `@/components/ui/<component>` for shadcn/ui, `@/lib/utils` for `cn`, `@/components/<name>` for another pattern.

**It works with both styles of shadcn/ui.** The default style of shadcn/ui is built on Base UI, and the older styles on Radix. A pattern must run on both:

- Use only the props that both have. In a menu, use `onClick` on an item, not `onSelect`. Put a menu label inside a `DropdownMenuGroup`.
- Do not style by `data-state` or by the inner parts of a component. Keep the open state of a `Collapsible` yourself (`open`, `onOpenChange`) and style from that.
- Do not use `asChild`.

**It renders on a server.** Next.js prerenders client components too. Do not read the clock during render: read it in an effect (see `useNow` in `approval-request.tsx`). Put `suppressHydrationWarning` on an element that shows a time in the reader's own format.

**Colour comes from the tokens.** Use the tokens of shadcn/ui (`bg-card`, `text-muted-foreground`, `border`), so a pattern follows the theme of the reader's app. For a state that has no token, use a Tailwind colour with its dark variant: `text-emerald-700 dark:text-emerald-400`.

**Every state has a preview.** `demo.tsx` exports the main preview as the default, and `States` with the other states: empty, refused, expired, no permission.

**Sample data is fictional.** Northwind Labs, Acme, example.com.

## How the site renders a pattern

The site has no Tailwind and no shadcn/ui in its own pages. A preview runs in a shadow root, with a style sheet that is compiled from `site/src/patterns/patterns.css` (Tailwind 4 and the neutral theme of shadcn/ui) and the site's own copies of the shadcn/ui components in `site/src/registry-ui/` (Radix). So a pattern looks on the site as it will in a new shadcn/ui project.

## Check in a real project

Before a release of the patterns, install them into a new project and build it. The site's own check uses the Radix copies, so only this catches a problem with the default style.

```bash
npx create-next-app@latest app --ts --tailwind --app --yes && cd app
npx shadcn@latest init -d -y
npx shadcn@latest add https://examples.lumoauth.dev/r/<name>.json   # for each pattern
npx next build
```

To test before the site is deployed, build the registry for a local address and serve `site/static`:

```bash
CATALOG_SITE_URL=http://127.0.0.1:3298 npm run patterns
python3 -m http.server 3298 --bind 127.0.0.1 --directory static
```

Run `npm run patterns` again afterwards, so that the registry files carry the public address.

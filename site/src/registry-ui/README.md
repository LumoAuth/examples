# shadcn/ui components for the previews

The agent UI patterns in `../../../registry/` import shadcn/ui components from `@/components/ui/*`, as they will in a reader's project. A reader gets those components from shadcn. This folder holds the site's own copies, so that the previews can render.

They follow the Radix style of shadcn/ui for Tailwind 4. The default style of shadcn/ui is built on Base UI, so keep each file to what both have: a pattern must not use a prop or a `data-` attribute that only one of them offers. `../../../registry/README.md` lists the rules.

One difference: `dropdown-menu.tsx` puts its menu in the preview's shadow root (see `../registry-lib/preview-portal.ts`).

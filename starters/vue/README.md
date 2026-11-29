# Vue starter

A minimal Vue 3, Vite, TypeScript, and Vue Router application that signs users in through the LumoAuth hosted page with `@lumoauth/client`.

## What you get

- An auth service in `src/auth/lumo.ts` around `LumoAuth`, `AuthModule`, and `LumoAuthSession`.
- PKCE sign-in, callback handling on `/auth/callback`, and sign-out with token revocation.
- A `beforeEach` route guard in `src/router.ts` that protects `/dashboard`.
- A permission check for `documents.edit` on one button in `src/views/DashboardView.vue`.

## Portal setup

Create a public application (**Single-page or mobile app**) in your LumoAuth organization:

1. Add `http://localhost:5173/auth/callback` under **Redirect URIs**.
2. Add `http://localhost:5173` under **Browser CORS origins** on the **Configuration** tab.

## Environment variables

Copy `.env.example` to `.env` and fill in your values:

| Variable | Value |
|---|---|
| `VITE_LUMOAUTH_DOMAIN` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `VITE_LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `VITE_LUMOAUTH_CLIENT_ID` | The client ID of a public application. |

## Run it

From the examples repository root:

```bash
cd starters/vue
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

## Typecheck and build

```bash
npx vue-tsc --noEmit
npm run build
```

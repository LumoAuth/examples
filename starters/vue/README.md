# Vue starter

A minimal Vue 3, Vite, TypeScript, and Vue Router application that signs users in through the LumoAuth hosted page with `@lumoauth/client`.

## What you get

- An auth service in `src/auth/lumo.ts` around `LumoAuth`, `AuthModule`, and `LumoAuthSession`.
- PKCE sign-in, callback handling on `/auth/callback`, and sign-out that revokes the refresh token and ends the LumoAuth session.
- A `beforeEach` route guard in `src/router.ts` that protects `/dashboard`.
- A permission check for `documents.edit` on one button in `src/views/DashboardView.vue`.

## Portal setup

Create a public application in the portal of your organization:

1. Open **Applications**, click **New application**, and choose **Single-page or mobile app**.
2. Enter `http://localhost:5173/auth/callback` as the **Redirect URI**, and click **Create application**.
3. On the **Configuration** tab, add `http://localhost:5173` under **Browser CORS origins**.
4. Add `http://localhost:5173/` under **Logout**, **Post-logout redirect URIs**, with the slash at the end.
5. Click **Save configuration**, and copy the client ID.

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
npm run typecheck
npm run build
npm run preview
```

`npm run preview` serves the production build on `http://localhost:5173`.

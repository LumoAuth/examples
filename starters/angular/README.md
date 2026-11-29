# LumoAuth Angular Starter

An Angular 19 standalone app with sign-in through the LumoAuth hosted page, built on `@lumoauth/client`.

## What is included

- `LumoAuthService` wrapping `LumoAuth`, `AuthModule` and `LumoAuthSession` with Angular signals (`isLoaded`, `isSignedIn`, `user`).
- Sign-in with PKCE, callback handling on `/auth/callback` and OIDC end-session sign-out.
- A functional route guard (`authGuard`) protecting `/dashboard`.
- A permission check (`document.edit`) that controls the **Edit document** button on `/dashboard`.

## Prerequisites

- Node.js 20 or later.
- A LumoAuth organization and a public (single-page) OAuth application.
- In the LumoAuth portal, add `http://localhost:4200/auth/callback` to the application's redirect URIs.
- Add `http://localhost:4200` under **Browser CORS origins** on the application's **Configuration** tab.

## Configuration

Angular reads browser settings from `src/environments/environment.ts`. Copy the values documented in `.env.example` into `src/environments/environment.ts`:

| Variable | `environment.ts` key | Value |
|---|---|---|
| `LUMOAUTH_URL` | `domain` | `https://app.lumoauth.dev` (or `https://eu.app.lumoauth.dev` for the EU region) |
| `LUMOAUTH_ORG_ID` | `orgId` | Your organization ID, for example `acme-corp` |
| `LUMOAUTH_CLIENT_ID` | `clientId` | The client ID of your public application |

Never place a client secret or organization API key in `environment.ts`.

## Run locally

```bash
cd starters/angular
npm install
npm start
```

Open `http://localhost:4200` in your browser and click **Sign in**.

## Build and typecheck

```bash
npm run typecheck
npm run build
```

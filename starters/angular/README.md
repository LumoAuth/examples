# LumoAuth Angular Starter

An Angular 22 app with sign-in through the LumoAuth hosted page, built on `@lumoauth/client`.

## What is included

- `LumoAuthService` wrapping `LumoAuth`, `AuthModule` and `LumoAuthSession` with Angular signals (`isLoaded`, `isSignedIn`, `user`).
- Sign-in with PKCE, callback handling on `/auth/callback` and sign-out that revokes the refresh token and ends the LumoAuth session.
- A functional route guard (`authGuard`) protecting `/dashboard`.
- A permission check (`documents.edit`) that controls the **Edit document** button on `/dashboard`.

## Before you start

You need Node.js 22.22, 24.15 or later. In the LumoAuth portal for your organization:

1. Open **Applications**, click **New application**, and choose **Single-page or mobile app**.
2. Enter `http://localhost:4200/auth/callback` as the **Redirect URI**, and click **Create application**.
3. On the **Configuration** tab, add `http://localhost:4200` under **Browser CORS origins**.
4. Add `http://localhost:4200/` under **Logout**, **Post-logout redirect URIs**, with the slash at the end.
5. Click **Save configuration**, and copy the client ID.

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

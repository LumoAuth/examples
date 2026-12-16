# React single-page app starter

A minimal Vite, React, and TypeScript app that signs people in through the hosted LumoAuth page with Authorization Code and PKCE.

## What you get

- `LumoAuthProvider` and `BrowserRouter` around the app in `src/main.tsx`.
- A header that changes with the session using `SignedIn`, `SignedOut`, `SignInButton`, and `UserButton`.
- A callback route at `/auth/callback` that exchanges the authorization code with `AuthCallback`.
- A protected `/dashboard` route that reads the profile with `useUser` and checks the permission `documents.edit` with `Protect`.

## Before you start

In the LumoAuth portal for your organization:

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
| `VITE_LUMOAUTH_CLIENT_ID` | The client ID of your public application. |

## Run it

```bash
cp .env.example .env
# Edit .env with your organization ID and client ID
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

# React single-page app starter

A minimal Vite, React, and TypeScript app that signs people in through the hosted LumoAuth page with Authorization Code and PKCE.

## What you get

- `LumoAuthProvider` and `BrowserRouter` around the app in `src/main.tsx`.
- A header that changes with the session using `SignedIn`, `SignedOut`, `SignInButton`, and `UserButton`.
- A callback route at `/auth/callback` that exchanges the authorization code with `AuthCallback`.
- A protected `/dashboard` route that reads the profile with `useUser` and checks a permission with `Protect`.

## Before you start

In the LumoAuth portal for your organization:

1. Open **Applications** and create a **Single-page or mobile app** (or use the built-in **Starter App**).
2. Add `http://localhost:5173/auth/callback` under **Redirect URIs**.
3. Add `http://localhost:5173` under **Browser CORS origins** on the **Configuration** tab, then click **Save configuration**.
4. Note your **Organization ID** and **Client ID**.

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
npx tsc --noEmit
npm run build
```

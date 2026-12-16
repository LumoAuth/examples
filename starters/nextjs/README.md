# LumoAuth Next.js starter

A minimal Next.js project that uses the App Router and signs users in with LumoAuth. It matches the project that `lumo init --framework next` creates.

## Quick start

Copy `.env.example` to `.env.local` and fill in your organization and client ID:

```bash
cp .env.example .env.local
```

Install dependencies and start the development server:

```bash
npm install
npm run dev
```

Open `http://localhost:3000` and select **Sign in**. LumoAuth opens your organization's hosted sign-in page and returns you to `/` after authentication.

## Create with the CLI

You can also scaffold the same project in a new folder with the `lumo` CLI:

```bash
lumo login --org acme-corp
lumo init --framework next --dir my-app --client-id YOUR_CLIENT_ID
```

`lumo init` reads the base URL and organization from your `lumo login` session and writes `.env.local` for you.

## Environment variables

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_LUMOAUTH_DOMAIN` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `NEXT_PUBLIC_LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `NEXT_PUBLIC_LUMOAUTH_CLIENT_ID` | The client ID of a public application that allows `http://localhost:3000/auth/callback`. |

Every new organization includes a **Starter App** client that already allows `http://localhost:3000/auth/callback` and the `http://localhost:3000` origin. Find its client ID in the portal under **Applications → Quickstarts → Next.js**, or run `lumo apps list`.

To use a different application, create a **Single-page or mobile app** in the portal under **Applications**. Add `http://localhost:3000/auth/callback` under **Redirect URIs** and `http://localhost:3000` under **Browser CORS origins** on its **Configuration** tab.

## Files

| File | What it does |
|---|---|
| `app/layout.tsx` | Wraps the application in `<LumoAuthProvider>` using the three environment variables. |
| `app/page.tsx` | Shows `<SignIn />` for a signed-out visitor and `<UserButton />` with the user's name after sign-in. |
| `app/auth/callback/page.tsx` | Mounts `<AuthCallback />` to complete the OAuth callback and redirect to `/`. |
| `package.json` | Declares `@lumoauth/nextjs`, Next.js, React and the scripts that run and build the app. |
| `next.config.mjs` | Sets the Turbopack root to this folder so that Next.js resolves local packages. |
| `tsconfig.json` | Configures TypeScript with strict checks for the Next.js App Router. |

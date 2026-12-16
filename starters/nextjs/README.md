# LumoAuth Next.js starter

A minimal Next.js project that uses the App Router and signs users in with LumoAuth. `lumo init --framework next` creates the same project, apart from the changes under [Differences from `lumo init`](#differences-from-lumo-init).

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
lumo login --org acme-corp --scope openid,profile,email
lumo init --framework next --dir my-app --client-id YOUR_CLIENT_ID
```

`lumo init` reads the base URL and organization from your `lumo login` session and writes `.env.local` for you.

## Environment variables

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_LUMOAUTH_DOMAIN` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `NEXT_PUBLIC_LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `NEXT_PUBLIC_LUMOAUTH_CLIENT_ID` | The client ID of a public application that allows `http://localhost:3000/auth/callback`. |

Every new organization has an application with the name **Starter App**. It allows the redirect URI `http://localhost:3000/auth/callback` and calls from the origin `http://localhost:3000`. Copy its client ID from **Applications** in the portal.

The Starter App has no post-logout redirect URI. Open its **Configuration** tab, enter `http://localhost:3000/` under **Logout**, **Post-logout redirect URIs**, and click **Save configuration**. Without it, sign-out ends on a LumoAuth page and not in your app.

To use an application of your own, create a **Single-page or mobile app** with the redirect URI `http://localhost:3000/auth/callback`. Then add `http://localhost:3000` under **Browser CORS origins** on its **Configuration** tab.

## Files

| File | What it does |
|---|---|
| `app/layout.tsx` | Wraps the application in `<LumoAuthProvider>` using the three environment variables. |
| `app/page.tsx` | Shows `<SignIn />` for a signed-out visitor and `<UserButton />` with the user's name after sign-in. |
| `app/auth/callback/page.tsx` | Mounts `<AuthCallback />` to complete the OAuth callback and redirect to `/`. |
| `package.json` | Declares `@lumoauth/nextjs`, Next.js, React and the scripts that run and build the app. |
| `tsconfig.json` | Configures TypeScript with strict checks for the Next.js App Router. |

## Differences from `lumo init`

- The project uses Next.js 16 and React 19. `lumo init` writes Next.js 14 and React 18.
- `app/page.tsx` gives `<SignIn />` the address of the sign-up page that LumoAuth hosts. Without it, **Sign up** leads to `/sign-up`, a page that the project does not have.

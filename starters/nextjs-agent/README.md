# Next.js agent

A Next.js project with an agent route that checks a permission and a route that asks a person for approval.

## What you get

- Sign-in for the person who uses the agent, using `<SignIn>` and `<AuthCallback>` from `@lumoauth/react`.
- An agent route at `/api/agent` that checks the `reports.send` permission with LumoAuth before it acts.
- An approval route at `/api/approval` that sends a request to the person's phone and waits for the answer.
- A server-side LumoAuth client in `lib/lumo.ts` that authenticates with the token of the agent.

## Create it

```bash
npx create-lumo-agent my-agent
```

The command asks for your LumoAuth domain, your organization ID and the client ID of the application. It writes the files and runs `npm install`.

Or run this folder directly from the `examples` repository:

```bash
cd starters/nextjs-agent
cp .env.example .env.local
npm install
npm run dev
```

Before you start the server, add `LUMOAUTH_AGENT_TOKEN` to `.env.local`. You can mint an agent token with `lumo agents token <agentId>`. Open `app/api/approval/route.ts` and replace `user@example.com` with your email address. That account needs the LumoAuth app on a phone, and the agent needs **May act on behalf of users** turned on.

## Settings

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_LUMOAUTH_DOMAIN` | The root address of LumoAuth, such as `https://app.lumoauth.dev`, without `/orgs/...`. |
| `NEXT_PUBLIC_LUMOAUTH_ORG_ID` | Your organization ID, for example `acme-corp`. |
| `NEXT_PUBLIC_LUMOAUTH_CLIENT_ID` | The client ID of the application. |
| `LUMOAUTH_AGENT_TOKEN` | Server-only access token of the agent. Mint one with `lumo agents token <agentId>`. |

## Files

| File | What it does |
|---|---|
| `lib/lumo.ts` | Creates the server-side LumoAuth client that authenticates with the agent token. |
| `app/api/agent/route.ts` | Checks the `reports.send` permission with LumoAuth before the agent runs a task. |
| `app/api/approval/route.ts` | Sends an approval request to the person's phone and waits for the answer. |
| `app/providers.tsx` | Wraps the application in `<LumoAuthProvider>` with the callback URL of the current origin. |
| `app/layout.tsx` | Defines the root layout and mounts the LumoAuth provider. |
| `app/page.tsx` | Renders `<SignIn>` when signed out and calls the agent and approval routes when signed in. |
| `app/callback/page.tsx` | Completes the OAuth redirect with PKCE using `<AuthCallback>`. |
| `package.json` | Lists the published `@lumoauth/client`, `@lumoauth/react`, Next.js, React and TypeScript packages. |
| `next.config.mjs` | Enables React strict mode and sets the Turbopack root directory. |
| `tsconfig.json` | Enables strict TypeScript checking and the `@/*` path alias. |

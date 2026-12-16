# Next.js agent

A Next.js project with an agent route that checks a capability and a route that asks a person for approval.

## What you get

- Sign-in for the person who uses the agent, using `<SignIn>` and `<AuthCallback>` from `@lumoauth/react`.
- An agent route at `/api/agent` that checks the capability `reports:send` with LumoAuth before it acts.
- An approval route at `/api/approval` that sends a request to the phone of the signed-in person and waits for the answer.
- Both routes refuse a caller who is not signed in to this app.
- A server-side LumoAuth client in `lib/lumo.ts` that authenticates with the token of the agent.

## Before you start

You need three things from the portal of your organization:

1. An application for the sign-in. Open **Applications**, click **New application**, choose **Single-page or mobile app**, and enter `http://localhost:3000/callback` as the **Redirect URI**. Then open its **Configuration** tab. Add `http://localhost:3000` under **Browser CORS origins** and `http://localhost:3000/` under **Logout**, **Post-logout redirect URIs**, and click **Save configuration**. The **Starter App** of your organization does not allow `/callback`.
2. An agent. Open **AI Agents**, **Agents**, and click **Register agent**. Choose **Client ID and secret** in the second step. In the third step, enter `reports:send` under **Custom capabilities** and turn on **May act on behalf of users**. Copy the agent ID, which starts with `agt_`.
3. An API key with the scope `admin:agents:write`, from **Developer tools**, **API keys**. The CLI uses it to get a token for the agent.

## Run it

From the root of the examples repository:

```bash
cd starters/nextjs-agent
cp .env.example .env.local
```

Fill in `.env.local`. Get the token of the agent with the `lumo` CLI. It is valid for one hour:

```bash
export LUMO_ORG=acme-corp
export LUMO_API_KEY=lmk_your_key
lumo agents token agt_your_agent
```

Then start the app:

```bash
npm install
npm run dev
```

Open `http://localhost:3000` and sign in. The first time, LumoAuth asks you to let the application read your profile: click **Authorize**.

- **Run agent task** shows `"ok": true`. For an agent without the capability, the answer is `"error": "denied"`.
- **Run risky task** sends "Wire $4,500 to vendor INV-7741" to your phone. You need the LumoAuth app on the phone, set up under **Sign-in & security** in your account. Without it, the answer is `"error": "approval_not_delivered"`, and LumoAuth sends you an email.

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
| `app/api/agent/route.ts` | Checks the sign-in of the caller and the capability `reports:send` of the agent before the task runs. |
| `app/api/approval/route.ts` | Sends an approval request to the phone of the signed-in person and waits for the answer. |
| `app/providers.tsx` | Wraps the application in `<LumoAuthProvider>` with the callback URL of the current origin. |
| `app/layout.tsx` | Defines the root layout and mounts the LumoAuth provider. |
| `app/page.tsx` | Renders `<SignIn>` when signed out and calls the agent and approval routes when signed in. |
| `app/callback/page.tsx` | Completes the OAuth redirect with PKCE using `<AuthCallback>`. |
| `package.json` | Lists the published `@lumoauth/client`, `@lumoauth/nextjs` and `@lumoauth/react`, and the Next.js, React and TypeScript packages. |
| `next.config.js` | Enables React strict mode. |
| `tsconfig.json` | Enables strict TypeScript checking and the `@/*` path alias. |

## Differences from `create-lumo-agent`

`npx create-lumo-agent my-agent` creates the same project, apart from these changes:

- Both routes answer only a person who signed in to this app. The page sends the access token of the person, and `verifyBearerRequest` checks it. In the generated project, anyone who reaches the server can call them.
- `/api/agent` asks with `agent.isAllowed('reports:send')`, which answers from the capabilities of the agent. The generated project asks for the permission `reports.send`, which an agent does not get from a capability.
- `/api/approval` asks the person who is signed in. It takes no approver from the request, and it keeps the approval token on the server.
- A refused call of the agent gives a JSON answer with the reason, and **Sign up** leads to the sign-up page that LumoAuth hosts.

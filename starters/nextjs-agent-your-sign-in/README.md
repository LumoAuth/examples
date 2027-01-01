# Next.js agent that keeps your sign-in

A Next.js application whose users sign in with the identity provider that you have, not with LumoAuth. The agent exchanges the token of the signed-in user for a LumoAuth token that names the user and the agent. LumoAuth then decides about each tool call of the agent: one call is allowed, one is blocked, and one asks a person.

The LumoAuth feature is named **Users from your identity provider**. Every plan includes it, and the Developer plan lets you register one identity provider.

## What you get

- A chat route at `/api/chat`, built with the Vercel AI SDK, with three tools behind LumoAuth Guard.
- `agentTokenForUser()` from `@lumoauth/nextjs/server`, in `lib/acting-for.ts`. It makes the token exchange for the signed-in user.
- Tools that work for the user of that token only. No tool takes a user as an argument, so the model cannot choose another user.
- A page that shows the claims `sub`, `act` and `subject_origin` of the agent's token, and one card for each tool call.
- A local stand-in for your identity provider, so that the application runs on your computer without an account at another company.
- One file, `lib/user.ts`, that you change to use Clerk, Auth0, Supabase or another identity provider.

## The local stand-in

`lib/stand-in.ts` and `app/stand-in/` are a stand-in for an identity provider. They are not a product, and they protect nothing: two demo users sign in with one click and without a password.

The stand-in does what this starter needs from a real identity provider. It keeps a session, and it issues a JWT for the signed-in user, signed with ES256, with the claims `iss`, `aud`, `sub`, `iat` and `exp`. `npm run setup` makes its signing key on your computer at the first run. The key is in `.stand-in/`, which is not under version control, and no key is in the repository.

The stand-in works only while `APP_URL` is a loopback address. Delete it before you deploy: the section [Use your identity provider](#use-your-identity-provider) names the files.

## Run it

You need Node.js 22 or newer and a LumoAuth organization in which you are an administrator.

```bash
cd starters/nextjs-agent-your-sign-in
npm install
npx lumoauth init --act-for-users
npm run setup
```

`npx lumoauth init --act-for-users` registers the agent. It opens your browser, and you approve the agent on a page of LumoAuth. Approve only when the page shows the code and the key fingerprint that the terminal prints. The agent asks for the capability `invoices:read` and for the right to act on behalf of users. The command stores the agent's private key in `.lumoauth/` and writes `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID` and `LUMOAUTH_HOME` to `.env.local`.

The command also writes five entries for a sign-in with LumoAuth (`NEXT_PUBLIC_LUMOAUTH_*` and `LUMOAUTH_SECRET`), and it prints a step about a callback route. This starter uses neither, because its users do not sign in with LumoAuth. You can delete the five entries.

`npm run setup` makes the key of the stand-in and prints the registration. It sends nothing to LumoAuth, because `npx lumoauth init` leaves no administrator credential on your computer. It prints lines such as these:

```text
Made the signing key of the stand-in in .stand-in/, readable by you only.

Register the stand-in in LumoAuth, in the organization acme-corp. Open:
  https://app.lumoauth.dev/orgs/acme-corp/portal/agents/identity-providers/new?preset=custom

Enter these values, and keep every other field as it is:
  Name             Local stand-in (development only)
  Issuer           https://stand-in.invalid/1fe45ac3540bde35
  Signing keys     choose "These keys", and paste this JSON Web Key Set:
                   {"keys":[{"kty":"EC","crv":"P-256","x":"...","y":"...","kid":"...","use":"sig","alg":"ES256"}]}
  Audiences        lumoauth-token-exchange
  Scopes at most   invoices:read
  Agents           tick agt_0123456789abcdef
```

Register the stand-in in one of two ways:

- **In the portal.** Open the printed address, enter the printed values, and select **Register the identity provider**. LumoAuth asks you to sign in again when your sign-in is not recent.
- **With the `lumo` CLI.** `npm run setup` also prints one command that starts with `lumo agents identity-providers add`. It needs an organization API key with the scope `admin:external-users:write` in `LUMOAUTH_API_KEY`.

The registration holds the public key itself. LumoAuth reads keys only from a public `https` address, and the stand-in runs on your computer. The issuer ends in `.invalid`, a name that no real server can have.

Then start the application:

```bash
npm run dev
```

Open `http://localhost:3000`, select **Sign in as Ada Park**, and select **Run the three tool calls**.

| Tool | Answer | Why |
|---|---|---|
| `list_invoices` | Allowed | The agent holds `invoices:read`. The tool returns the invoices of Ada Park only. |
| `delete_customer_records` | Blocked | The agent does not hold `customers:delete`, and the Guard blocks a deleting call that is not granted. |
| `refund_invoice` | Asks a person | The agent does not hold `refunds:create`, so the Guard asks the owner of the agent. |

Sign out and sign in as Ben Ortiz. The agent then gets another token, and the same tools work on the invoices of Ben Ortiz.

## The token for the user

`lib/acting-for.ts` has the call:

```ts
import { agentTokenForUser } from '@lumoauth/nextjs/server';

const token = await agentTokenForUser(userToken, { agent, scope: 'invoices:read' });
```

`userToken` is the function of `lib/user.ts` that returns the JWT of the signed-in user, or `null`. The agent sends that JWT to the token endpoint of your organization, in an OAuth token exchange (RFC 8693), and proves who it is with its own key. LumoAuth checks the signature, `iss`, `aud`, `exp` and `iat` of the JWT against the registration. Its answer is an access token with these claims:

| Claim | Value | On the page of this starter |
|---|---|---|
| `sub` | The ID of the user in LumoAuth. It stays the same for one registration and one user. | A UUID |
| `act` | The agent that acts: `act.sub` is `agent_` plus the ID of the agent. | `agent_agt_0123456789abcdef` |
| `subject_origin` | The issuer that you registered, and the `sub` of the user's token there. | `https://stand-in.invalid/...` and `user_ada` |
| `scope` | What the agent may do for this user. | `invoices:read` |

The token carries no name and no email address of the user. The tools of this starter find the invoices by `subject_origin.sub`, which is the user ID of your own identity provider.

LumoAuth refuses the exchange unless both of these are true: the agent is on the list of the registration, and **Act on behalf of users** is on for the agent. The token lasts as long as the registration allows (900 seconds by default), and never longer than the user's token. When LumoAuth refuses, the page shows the sentence that LumoAuth sent and a link to the page that explains it.

`agentTokenForUser()` keeps its answer in the memory of the process for the same user token and scope. With a new user token, the agent makes a new exchange. Each exchange counts as one machine token of the month in your plan, so return the same user token from `userToken()` while that token is valid.

In this starter the tools run in the same process, so the agent does not send the token anywhere. In your product the agent sends it to your API or to your MCP server, and that server verifies it. The recipe [An agent reads only the documents of its user](https://examples.lumoauth.dev/recipes/delegation/documents-of-the-user) shows that server.

## Who answers when a call asks a person

The owner of the agent answers. The signed-in user does not.

The Guard sends the request for `refund_invoice` to LumoAuth as the agent, without a user in it. LumoAuth shows it to the owner of the agent: the person who approved the agent during `npx lumoauth init`. The card on the page shows the link **Answer in LumoAuth**. The owner opens it, signs in to LumoAuth, and approves or denies. The owner can also answer in the LumoAuth app. The request shows the tool, the capability and the arguments of the call. It does not show the user for whom the agent acts.

A user from your identity provider cannot answer a request in LumoAuth, because that account cannot sign in there. A request that names such a user as the person to ask is refused with `409 user_cannot_answer`, and nothing is stored or sent.

When the owner of the agent is the wrong person for a decision, you have two other ways:

- **Ask the user in your own product.** Your page shows the question, and your server tells the agent the answer. The Guard option `approvals` takes your own function for this.
- **Have a reviewer of your organization decide.** The agent sends a just-in-time request with the exchanged token. The token carries the user, and a member with the permission `jit.approve` decides. See [Who answers when a request waits for a person](https://docs.lumoauth.dev/agents/users-from-your-identity-provider#who-answers).

## Use your identity provider

Change `lib/user.ts`: `currentUser()` returns the signed-in user, and `userToken()` returns a JWT of your identity provider for that user. Then delete `lib/stand-in.ts`, `app/stand-in/` and `scripts/setup.mjs`, and replace the sign-in buttons in `app/page.tsx` with the sign-in of your library.

LumoAuth accepts a token that fits all of these rules:

- It is a JWT that is signed with RS256, ES256 or another asymmetric algorithm. A token that is signed with a shared secret (HS256) is refused.
- It carries `iss`, `sub`, `aud`, `exp` and `iat`.
- `iss` equals the **Issuer** of the registration, character for character, and `aud` holds one of its **Audiences**.
- It was issued at most 600 seconds ago. The field **Oldest accepted token, in seconds** of the registration changes this, up to 3,600.

Register the identity provider under **AI Agents › Users from your identity provider**, with the choice for your provider. The section **Check a token** of that page shows for a pasted token which check fails. The sections below have the lines for `userToken()` and what to set at the provider. Each statement about a provider was read on the named page of that provider on 2027-01-01. None of the four was run for this starter.

### Clerk

```ts
import { auth } from '@clerk/nextjs/server';

export async function userToken(): Promise<string | null> {
  const { getToken } = await auth();
  return getToken({ template: 'lumoauth' });
}
```

- `getToken({ template })` returns the token of a JWT template, and its type is `Promise<string | null>`. See [`auth()`](https://clerk.com/docs/reference/nextjs/app-router/auth) and the [Auth object](https://clerk.com/docs/reference/backend/types/auth-object).
- The default claims of a Clerk session token do not include `aud`: see [Session tokens](https://clerk.com/docs/guides/sessions/session-tokens). So create a JWT template with the name `lumoauth` on the **JWT templates** page of the Clerk Dashboard, and give it a fixed `aud` claim, such as `{"aud": "https://api.example.com"}`. See [JWT templates](https://clerk.com/docs/guides/sessions/jwt-templates). Enter the same value under **Audiences** in LumoAuth.
- The `sub` claim of a template token is the ID of the user in Clerk, and a template cannot change it (same page).
- **Issuer** is the Frontend API URL of your Clerk instance. The keys are at that URL followed by `/.well-known/jwks.json`. See [Manual JWT verification](https://clerk.com/docs/guides/sessions/manual-jwt-verification).
- Clerk signs with RS256: see [Signing keys](https://clerk.com/docs/guides/sessions/signing-keys).
- A template token lasts 60 seconds by default. The setting **Token lifetime** of the template changes this (JWT templates page). The agent's token for the user never lasts longer than the user's token, so a longer lifetime, such as 300 seconds, means fewer exchanges.

### Auth0

```ts
import { auth0 } from './auth0'; // export const auth0 = new Auth0Client({ authorizationParameters: { audience: 'https://api.example.com' } });

export async function userToken(): Promise<string | null> {
  if (!(await auth0.getSession())) return null;
  const { token } = await auth0.getAccessToken();
  return token;
}
```

- `getSession()` and `getAccessToken()` are the server calls of `@auth0/nextjs-auth0` version 4. See its [examples](https://github.com/auth0/nextjs-auth0/blob/main/EXAMPLES.md). `getAccessToken()` throws an `AccessTokenError` when it cannot get a token, so the function asks for the session first.
- Request the access token for one of your own APIs, with `audience` in `authorizationParameters` (same page). Without an audience, Auth0 issues an opaque token, which LumoAuth refuses. With the identifier of your API, the token is a JWT. See [Get access tokens](https://auth0.com/docs/secure/tokens/access-tokens/get-access-tokens).
- Enter the identifier of the API under **Audiences**. The `aud` claim can be a list that also holds the `/userinfo` address of your domain: see [Access token profiles](https://auth0.com/docs/secure/tokens/access-tokens/access-token-profiles). LumoAuth accepts a list when one value is an accepted audience.
- **Issuer** is `https://{yourDomain}/`, with the slash at the end (same page). The keys are at `https://{yourDomain}/.well-known/jwks.json`: see [JSON Web Key Sets](https://auth0.com/docs/secure/tokens/json-web-tokens/json-web-key-sets).
- Choose RS256 as the signing algorithm when you create the API. Auth0 sets this value at creation, and it cannot be changed afterward. See [API settings](https://auth0.com/docs/get-started/apis/api-settings).
- The `sub` claim is the ID of the user in Auth0, such as `auth0|6553da60a54af58e29493993` (Access token profiles).
- An access token of your API is valid for 86,400 seconds by default (API settings). LumoAuth refuses a token that is older than **Oldest accepted token, in seconds**, which is 3,600 at most. So set that field to 3,600, and set the token lifetime of the API to 3,600 seconds or lower: see [Update access token lifetime](https://auth0.com/docs/secure/tokens/access-tokens/update-access-token-lifetime). A valid token is then never too old.

### Supabase

```ts
import { createClient } from './supabase/server'; // the server client of the Supabase guide for Next.js

export async function userToken(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
```

- The Supabase guide for Next.js creates the server client in `lib/supabase/server.ts`, and it names `getSession()` as the call for the raw session with the access token. See the [Next.js guide of Supabase Auth](https://supabase.com/docs/guides/auth/server-side/nextjs).
- The same guide says that you must never trust `getSession()` in server code to protect pages and data, and that `getClaims()` is the call for that. So `currentUser()` uses `getClaims()`. `userToken()` can read the session, because LumoAuth verifies the signature of the token itself.
- The project must sign with an asymmetric key, ES256 or RS256. The keys are then at `https://{project-ref}.supabase.co/auth/v1/.well-known/jwks.json`. That address returns no keys while the project signs with the shared secret. See the pages [signing keys](https://supabase.com/docs/guides/auth/signing-keys) and [JWTs](https://supabase.com/docs/guides/auth/jwts).
- **Issuer** is `https://{project-ref}.supabase.co/auth/v1`. The `aud` claim of a signed-in user is `authenticated`, so enter `authenticated` under **Audiences**. The `sub` claim is the ID of the user. See the [JWT fields page](https://supabase.com/docs/guides/auth/jwt-fields).
- An access token is valid for 1 hour by default: see the [sessions page](https://supabase.com/docs/guides/auth/sessions). Set **Oldest accepted token, in seconds** to 3,600, so that a valid token is never too old.

### Firebase

Firebase needs more than a change of `lib/user.ts`. The ID token of the user is in the browser: the page gets it with `getIdToken()` and sends it to your server over HTTPS. See [Verify ID tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens). So the page must send the ID token with each request, for example in the `Authorization` header, and `userToken()` returns that value. `currentUser()` must verify the ID token, as the same page describes. This starter has no code for that.

- Exchange the ID token. Its `iss` is `https://securetoken.google.com/{project-id}`, its `aud` is the project ID, its `sub` is the `uid` of the user, and it is signed with RS256 (same page).
- A session cookie of the Firebase Admin SDK has another issuer, `https://session.firebase.google.com/{project-id}`. See [Manage session cookies](https://firebase.google.com/docs/auth/admin/manage-cookies). A registration of the first issuer refuses it.
- Firebase publishes its public keys as X.509 certificates, and says to read them again when the `max-age` of its answer has passed (Verify ID tokens). A registration reads a JSON Web Key Set, so you give LumoAuth an address that serves the same keys in that form, or you paste the keys and replace them when they change.
- An ID token lasts for an hour: see [Manage user sessions](https://firebase.google.com/docs/auth/admin/manage-sessions). `getIdToken()` returns the current token unless it expires in the next five minutes: see [`User`](https://firebase.google.com/docs/reference/js/auth.user). Set **Oldest accepted token, in seconds** to 3,600.

## Settings

| Name | Value |
|---|---|
| `LUMOAUTH_URL` | The root address of LumoAuth. Written by `npx lumoauth init`. |
| `LUMOAUTH_ORG_ID` | Your organization ID. Written by `npx lumoauth init`. |
| `LUMOAUTH_HOME` | The folder of the agent's private key: `.lumoauth`. Written by `npx lumoauth init`. |
| `APP_URL` | The address of this application. The default is `http://localhost:3000`. A request from a page of another origin is refused. |
| `AI_GATEWAY_API_KEY` | Optional. A key of the Vercel AI Gateway. With it, a real model chooses the tool calls. |
| `AGENT_MODEL` | Optional. The model for the AI Gateway. |

Without a model key, a scripted model calls the three tools in the same order for every message.

## Files

| File | What it does |
|---|---|
| `lib/user.ts` | The only file that you change for your identity provider: `currentUser()`, `userToken()` and `requireUser()`. |
| `lib/acting-for.ts` | Gets the agent's token for the signed-in user with `agentTokenForUser()`, and reads its claims. |
| `lib/lumoauth.ts` | Creates the agent from the stored key, and the Guard with its three answers. |
| `lib/tools/index.ts` | Builds the three tools for the user of the token and puts each behind the Guard. |
| `lib/tools/list-invoices.ts`, `delete-customer-records.ts`, `refund-invoice.ts` | The three tools. Each works on the data of one user. |
| `lib/tools/data.ts` | Sample invoices of the two demo users, in the memory of the server. |
| `app/api/chat/route.ts` | Refuses a request without a user or without a token for the user, then runs the conversation. |
| `app/page.tsx`, `app/chat.tsx` | The page: the sign-in, the claims of the token, and one card for each tool call. |
| `lib/stand-in.ts`, `app/stand-in/` | The local stand-in for your identity provider. Delete them with your own sign-in in place. |
| `scripts/setup.mjs` | `npm run setup`: makes the key of the stand-in and prints the registration. |

## Checks

```bash
npm run typecheck
npm run build
```

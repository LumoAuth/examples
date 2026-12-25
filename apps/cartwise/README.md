# Cartwise

Cartwise is a specialty coffee shop that accepts its customers' own AI personal agents under **Personal Agent Protocol 1.0** ("Poppy") with LumoAuth.

An agent that has never been registered with Cartwise discovers the shop from `/.well-known/poppy.json`, starts a signed-out Poppy Session to browse the coffee catalog and build a cart, signs the customer in with PKCE or Device Sign-In and DPoP-bound tokens when an order needs the account, and stops when the customer ends access on the LumoAuth account page.

## Architecture

```mermaid
flowchart LR
  Customer["Customer (Browser / Phone)"] -->|"Approves scopes or revokes access"| LumoAuth["LumoAuth Organization"]
  Agent["Test Personal Agent (CIMD + DPoP)"] -->|"1. Discover poppy.json"| Shop["Cartwise Shop API (Express)"]
  Agent -->|"2. Direct PKCE or Device Sign-In"| LumoAuth
  Agent -->|"3. Poppy-Session + DPoP + Token"| Shop
  Shop -->|"4. poppySession() verify"| LumoAuth
  Shop -->|"Proxies discovery docs"| LumoAuth
```

## Parts

| Folder | Stack | Job |
|---|---|---|
| `seed/` | Node.js 20+ (zero dependencies) | Turns on Personal Agent Protocol for your organization, creates the confidential `Cartwise Shop API` application with `poppy:verify`, and creates the fictional test customer `maya.chen@example.com`. |
| `shop-api/` | Express 5, `@lumoauth/express` (`poppySession()`), `@lumoauth/backend` | Proxies `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource`, serves `/api/catalog`, `/api/cart`, `/api/orders`, `/api/tasks`, browser-session join, and the live `/how-this-works` dashboard. |
| `personal-agent/` | Node.js 20+ (`node:crypto`) | Generates CIMD metadata (`agent.json` + `jwks.json`), discovers Cartwise, signs in with PKCE or Device Sign-In and DPoP proofs, shops for coffee, and prints a structured "How this works" trace. |
| `e2e/` | Node.js 20+, Playwright | The walkthrough as a test (`--check` offline mode, and a live mode that signs in with a browser). |

## Setup

### 1. Copy `.env.example` and install dependencies

```bash
cp .env.example .env
npm run install:all
```

Edit `.env` and set:

- `LUMOAUTH_URL` (`https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev`)
- `LUMOAUTH_ORG_ID` (your sandbox organization slug)
- `LUMOAUTH_API_KEY` (an API key from **Developer tools -> API keys** with the read and write scopes `admin:settings:read`, `admin:settings:write`, `admin:clients:read`, `admin:clients:write`, `admin:users:read`, and `admin:users:write`)
- `COMPANY_DOMAIN` (for example `shop.example.com`)

### 2. Seed your LumoAuth organization

```bash
npm run seed
```

`npm run seed` is idempotent: running it twice changes nothing and creates no duplicates. Copy all the values that it prints into `.env`. `LUMOAUTH_CLIENT_SECRET` and `CARTWISE_CUSTOMER_PASSWORD` are printed only on the first run.

### 3. Start the Cartwise Shop API

```bash
npm run dev
```

Open `http://localhost:8787/how-this-works` in your browser. The top panel confirms that every required setting is present (or names any missing variable with a direct link to the LumoAuth portal page that creates it), and the trace updates live as requests arrive. The dashboard has no sign-in of its own, so it answers only while `PUBLIC_ORIGIN` is a localhost address.

To run with Docker Compose instead:

```bash
docker compose up --build
```

## Walkthrough

### 1. Verify the test agent's cryptography offline

```bash
npm run agent:self-test
```

### 2. Create the test personal agent's CIMD identity

LumoAuth fetches an agent's metadata document (`agent.json`) and public keys (`jwks.json`) from a **public HTTPS address** (never `localhost`). Generate the files once and host only the `public/` folder:

```bash
npm run agent -- keygen --client-id https://<your-public-host>/cartwise-agent/agent.json
```

Host `personal-agent/.cartwise-agent/public/agent.json` and `jwks.json` at that HTTPS address with `Content-Type: application/json` and no redirects. Never host `private-keys.json`. Set `LUMOAUTH_AGENT_CLIENT_ID` in `.env` to the address of `agent.json`.

With Docker Compose, `docker compose --profile cimd-preview up agent-metadata` serves the two files at `http://localhost:8788/cartwise-agent/`. Put a public HTTPS tunnel in front of that port.

### 3. Discover Cartwise and shop signed out

```bash
npm run agent -- discover shop.example.com --insecure-local http://localhost:8787
npm run agent -- catalog --insecure-local
npm run agent -- cart-add ethiopia-yirgacheffe-340g --qty 2 --insecure-local
npm run agent -- tasks --insecure-local
npm run agent -- tasks --hosted --insecure-local
```

`tasks` reads the shop's own list. `tasks --hosted` reads the list that LumoAuth serves.

Each request carries a fresh `Poppy-Session` JWT signed by a delegated P-256 key. Cartwise stores the cart under LumoAuth's verified `session.id`, and every verified step appears live at `http://localhost:8787/how-this-works`.

### 4. Hit the `401` challenge and sign Maya Chen in

```bash
npm run agent -- orders --insecure-local
# -> HTTP 401: WWW-Authenticate: Bearer scope="orders:read"

npm run agent -- sign-in --scope "orders:read orders:write"
# Or use Device Sign-In on a phone:
# npm run agent -- sign-in --device --scope "orders:read orders:write"
```

Open the printed sign-in link and sign in as `maya.chen@example.com`. Keep both permissions selected and click **Connect**. With `--device`, enter the printed code and click **Authorize**. The agent exchanges the code with PKCE and a DPoP proof, receiving a DPoP-bound access token and refresh token.

### 5. List orders and place a coffee order

```bash
npm run agent -- orders --insecure-local
npm run agent -- order --insecure-local
```

`order` submits the current Session cart to `POST /api/orders` with an `Idempotency-Key` header, `Poppy-Session`, `Authorization: DPoP ...`, and a fresh `DPoP` proof. Inspect the decoded `Poppy-Session`, `poppy_dlg`, and `DPoP` headers in `/how-this-works`.

### 6. End access and confirm the shop refuses the agent

First click **End session in LumoAuth** on `/how-this-works` and run `npm run agent -- orders --insecure-local`. LumoAuth refuses the old Session with `400 session_ended`. The agent starts a new Session with an empty cart and is still signed in: the end of a Session does not end the access.

Then open LumoAuth's **Authorized apps** page (`/account/consents?orgId=<your-org>`) as `maya.chen@example.com`. Click **Remove access** next to **Cartwise Test Agent**, confirm, and run:

```bash
npm run agent -- orders --insecure-local
```

LumoAuth rejects the revoked token with `401 invalid_token`, the refresh check returns `invalid_grant`, and the agent clears its local tokens and stops.

## Automated check

```bash
# Offline & local route verification:
npm run test:e2e:check

# The whole walkthrough against your organization, in a browser:
npm install
npx playwright install chromium
npm run test:e2e
```

The live check needs `LUMOAUTH_AGENT_CLIENT_ID` and `CARTWISE_CUSTOMER_PASSWORD` in `.env`, and the two public files of the agent at their HTTPS address. Without them, it runs the discovery checks and says what it skipped.

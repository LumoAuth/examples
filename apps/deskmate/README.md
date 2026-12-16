# Deskmate

Deskmate is an enterprise chat assistant for Northwind Labs that reaches a second company application — the Northwind Labs Wiki — on behalf of the signed-in employee, without showing a consent screen.

It demonstrates **LumoAuth Cross App Access (ID-JAG)** across two organizations:

- **Organization A (Identity Provider)** authenticates the employee into Deskmate and enforces the policy that allows Deskmate to request `wiki:read` assertions for Organization B.
- **Organization B (Wiki Resource Server)** trusts Organization A, verifies the signed ID-JAG against Organization A's JWKS, matches the employee by verified email address, and issues an `at+jwt` access token with an `act` delegation claim and no refresh token.
- **Wiki API (FastAPI)** verifies Organization B's access token locally with `lumoauth.fastapi.require_access_token` and serves internal company policy articles.

## Architecture

```
Employee Browser
   │  1. Sign in (OIDC + PKCE)
   ▼
Deskmate Assistant (Next.js, port 3000) ──► Organization A (IdP)
   │  2. POST /oauth/token (RFC 8693 token-exchange -> ID-JAG)
   │  3. POST /oauth/token (RFC 7523 jwt-bearer -> Wiki access token, no consent)
   ▼                                    ──► Organization B (Wiki AS, trusts Org A)
Northwind Wiki API (FastAPI, port 8001)
   │  4. GET /articles?q=... (verifies Org B JWT + wiki:read scope)
```

## Parts

| Folder | Stack | Job |
|---|---|---|
| `assistant/` | Next.js, `@lumoauth/nextjs` | Employee sign-in at Organization A, chat workspace, both Cross App Access token requests, first-run `ConfigCheck`, and the live `HowThisWorks` token panel. |
| `wiki-api/` | FastAPI, `lumoauth[fastapi,verify]` | Verifies Organization B access tokens (`aud` = `WIKI_RESOURCE_URI`, scope `wiki:read`), serves company policy articles, and returns verified caller identity and `act` claims. |
| `seed/` | Node.js 20+ | Idempotent seed script that configures both organizations via the LumoAuth Admin API. |
| `e2e/` | Node.js 20+, Playwright | The walkthrough as a browser test, and a `--check` mode that needs no organization. |

## Prerequisites

- Node.js 20+ and Python 3.11+ (or Docker Compose).
- Two LumoAuth organizations (for example `northwind-idp` for Organization A and `northwind-wiki` for Organization B).
- Check that your plan includes Cross App Access in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix) for both organizations.
- One Admin API key for each organization:
  - **Organization A**: `https://app.lumoauth.dev/orgs/<org-a>/portal/settings/api-keys` with scopes `admin:settings:read`, `admin:settings:write`, `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`.
  - **Organization B**: `https://app.lumoauth.dev/orgs/<org-b>/portal/settings/api-keys` with scopes `admin:settings:read`, `admin:settings:write`, `admin:permissions:read`, `admin:permissions:write`, `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`.

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/deskmate
cp .env.example .env
```

1. Open `.env` and fill in `NEXT_PUBLIC_LUMOAUTH_ORG_ID`, `LUMOAUTH_IDP_API_KEY`, `WIKI_ORG_ID`, and `WIKI_API_KEY`.
2. Run the idempotent seed script:

   ```bash
   npm run seed
   ```

   `npm run seed` enables the IdP role on Organization A, enables the resource role on Organization B, registers the `wiki:read` scope, creates the confidential clients **Deskmate Assistant** (Org A) and **Northwind Wiki** (Org B), and ensures `alex.morgan@northwind-labs.example` exists with a verified email address in both organizations. Running it a second time creates no duplicates.

3. Paste the printed settings into `.env`. The client secrets and `TEST_USER_PASSWORD` are printed only on the first run. `npm run seed -- --rotate-secrets` issues new client secrets.
4. Complete the two Cross App Access trust links in the portal (using the exact URLs and client IDs that `npm run seed` prints):
   - **Organization A** (`/orgs/<org-a>/portal/delegation`): in step 3 of the page, turn on **Can obtain assertions** for **Deskmate Assistant**. In step 4, click **Add your first policy**. Enter Organization B's issuer as **Target authorization server**, the client ID of **Northwind Wiki** as **Client ID at the target**, and `wiki:read` as **Allowed scopes**.
   - **Organization B** (`/orgs/<org-b>/portal/delegation`): in step 3 of the page, turn on **Can redeem assertions** for **Northwind Wiki**. In step 2, click **Register your first provider**. Enter Organization A's issuer as **Issuer URL**, and select **Northwind Wiki** under **Who may redeem these assertions**.
5. Install dependencies and start both services:

   ```bash
   npm --prefix assistant install
   python3 -m venv wiki-api/.venv && wiki-api/.venv/bin/pip install -r wiki-api/requirements.txt
   npm run dev
   ```

   Or run everything with Docker Compose:

   ```bash
   docker compose up --build
   ```

## Walkthrough

1. Open `http://localhost:3000` and click **Sign in with Organization A**. Sign in as `alex.morgan@northwind-labs.example` with `TEST_USER_PASSWORD`. Organization A asks once whether Deskmate may use the account: click **Authorize**.
2. Ask **"What did the wiki say about the travel policy?"** and open the **How this works** panel on the right.
   - Inspect Step 2 to see the single-use `oauth-id-jag+jwt` issued by Organization A (`aud` = Organization B, `client_id` = Organization B Wiki client ID, `email_verified: true`).
   - Inspect Step 3 to see the `at+jwt` access token minted by Organization B with `act.iss` pointing back to Organization A, `aud` set to `http://localhost:8001`, and no consent screen.
   - Inspect Step 4 to see the FastAPI Wiki API answer with the Corporate Travel Policy and verified caller identity.
3. Open **Cross-app access** in Organization A (**AI Agents → Agent rules → Cross-app access**). In the actions menu of the policy, click **Edit…** and clear **Active**, or click **Delete**. Ask the question again. Organization A refuses Step 2 with `invalid_target`.
4. Open **Audit logs** in both portals: Organization A records `xaa.id_jag_issued` (and `xaa.id_jag_rejected` after Step 3), and Organization B records `xaa.id_jag_redeemed`.

## Automated verification

```bash
# Offline wiring and local health check
npm run test:e2e:check

# The whole walkthrough in a browser, with both parts running and the portal links in place
npm install
npx playwright install chromium
npm run test:e2e

# Walkthrough step 3: pause or delete the policy in Organization A first
npm run test:e2e -- --expect-refused
```

The live test signs in with `TEST_USER_EMAIL` and `TEST_USER_PASSWORD` from `.env`. It also tests the refusals: a target and a scope outside the policy, a second use of one assertion, and tokens that the Wiki API must not accept.

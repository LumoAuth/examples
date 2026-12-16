# Coretable — B2B SaaS project tool on LumoAuth

Coretable is a multi-customer project management application built on LumoAuth. Every business customer is a LumoAuth customer organization with its own members, roles, isolated projects board, and self-service admin portal:

- **Acme** (`acme.test`): enterprise customer signing in with SAML 2.0 through a local SimpleSAMLphp identity provider and provisioning users and roles with SCIM 2.0.
- **Globex** (`globex.test`): enterprise customer signing in with OpenID Connect.
- **Northwind Studio** (`northwind-studio.test`): five-person studio signing in with email and password.

## Architecture

- **`web/`** (Next.js 16 + `@lumoauth/nextjs`): handles PKCE sign-in, sealed httpOnly sessions, customer organization switching (`?organization=<slug>`), email-first SSO routing (`?login_hint=<email>`), customer self-service admin portal launching, new-company sign-up, a first-run configuration check, and an interactive **How this works** panel displaying live requests and decoded JWT claims.
- **`api/`** (Express 5 + `@lumoauth/express`, `@lumoauth/backend`, `@lumoauth/agent`): verifies JWT access tokens locally against LumoAuth's JWKS, enforces `org_slug` isolation and `org_role` permissions (`owner`, `admin`, `editor`, `viewer`), performs live token introspection so SCIM deactivation ends sessions immediately, and ingests HMAC-signed `organization.*` and `user.*` webhooks on `POST /webhooks`.
- **`mock-idp/`** (SimpleSAMLphp container + `scim-sync.mjs`): plays Acme's SAML 2.0 identity provider on `http://localhost:8080` and pushes SCIM 2.0 user creations, group-to-role updates, and deactivations to LumoAuth.

## Prerequisites

- Node.js 20+
- Docker (for Acme's local SAML 2.0 identity provider container)
- A LumoAuth sandbox organization and an Admin API key (`lmk_...`) created at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys/create`. `.env.example` lists the scopes that the key needs.

## Quick start

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/coretable
cp .env.example .env
```

Open `.env` and fill in `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, and `LUMOAUTH_API_KEY`. Then seed your LumoAuth organization (running it twice creates no duplicates):

```bash
npm run seed
```

Copy the printed environment block into `.env`. It holds the client ID and secret, `LUMOAUTH_SECRET`, `SCIM_TOKEN`, and `DEMO_PASSWORD`, which is the password of the demo accounts.

Install dependencies for both parts and start Coretable:

```bash
npm run install:all
docker compose up -d saml-idp
npm run dev
```

Or run every service together in Docker Compose:

```bash
docker compose up --build
```

Open `http://localhost:3000`.

## Connect Acme SAML SSO and Globex OIDC SSO

SAML and OpenID Connect identity providers belong to your top-level LumoAuth organization and route people by email domain. Add them in the LumoAuth Portal:

1. **Read the metadata of Acme's identity provider:**
   ```bash
   docker compose up -d saml-idp
   curl http://localhost:8080/simplesaml/saml2/idp/metadata.php
   ```
2. **Add Acme SAML SSO** at `https://app.lumoauth.dev/orgs/<org>/portal/saml-idps/new`:
   - Choose **Paste the metadata XML instead**, paste the XML, and select **Fetch from metadata URL**. This fills in the entity ID, the addresses, the certificate, and the fingerprint.
   - **Display name**: `Acme SAML SSO`
   - **Allowed email domains**: `acme.test`, with **Just-in-time provisioning** and **Send people with these email domains here** turned on.
3. **(Optional) Add Globex OIDC SSO** at `https://app.lumoauth.dev/orgs/<org>/portal/oidc-idps/new`. The issuer must have a public `https://` address. A second LumoAuth organization works as the test identity provider: create a confidential application there with the callback URL `https://app.lumoauth.dev/orgs/<org>/oidc/rp/callback`, and use `https://app.lumoauth.dev/orgs/<second-org>/api/v1` as the issuer. Set the domain `globex.test`.

LumoAuth does not connect an existing account to an identity provider on its own. `claire.wong@acme.test` and `diego.santos@globex.test` come from the seed script, so their first SSO sign-in is refused. Link such an account first: open the user in the Portal, choose **Edit**, and add the identity under **Federated identities**. The same applies to a person whom SCIM created before their first SAML sign-in.

## Receive webhooks locally

LumoAuth sends webhooks only to a public `https://` address. Open a public HTTPS tunnel to port 4000, set `WEBHOOK_PUBLIC_URL=https://<tunnel host>/webhooks` in `.env`, and run `npm run seed` again. Copy the printed `LUMOAUTH_WEBHOOK_SECRET` into `.env` and restart `npm run dev`. The API refuses every delivery without a valid signature. LumoAuth sends deliveries from a queue, so an event can arrive some seconds after the change.

## Walkthrough

LumoAuth shows a consent page the first time that a person signs in to Coretable: choose **Authorize**. A person who belongs to more than one customer, such as Maya, first chooses the organization.

1. **Password sign-in and organization switch:** open `http://localhost:3000` and sign in as `maya.chen@northwind-studio.test` with `DEMO_PASSWORD`. Choose **Northwind Studio**. Read the decoded `org_slug` and `org_role` claims in **How this works**. Click **Test cross-org isolation**: the API returns `403 not_your_organization`. Switch to **Acme** in the organization switcher. Maya is an editor there, and **Delete** returns `403 role_not_allowed`.
2. **Customer Admin Portal:** switch back to **Northwind Studio**, open **Team & Self-Service**, click **Open Customer Admin Portal**, and invite a colleague under **Invitations**.
3. **SAML sign-in:** sign out, enter `jordan.lee@acme.test`, and sign in at `http://localhost:8080` as `jordan` with password `password`. LumoAuth creates the account. Coretable shows no projects yet, because Jordan is not a member of a customer organization.
4. **SCIM provisioning:** give Jordan the `Editor` group and the membership in Acme:
   ```bash
   npm run scim:provision
   ```
   LumoAuth ends the sessions of a person whose roles change. Sign in as Jordan again to open the board of Acme.
5. **Offboarding:** deactivate Jordan, then click **Refresh session** in his browser. The API answers `401 session_ended`, and Jordan cannot sign in again.
   ```bash
   npm run scim:deactivate
   npm run scim:reactivate   # gives the access back
   ```
6. **Company sign-up:** sign out and fill in **Start a new company workspace**. LumoAuth creates the customer organization and emails the invitation to its first administrator. A name that exists already is refused.

## Automated checks

```bash
npm run test:check   # Files, settings, webhook signatures, and the local endpoints
npm install
npx playwright install chromium
npm run test:e2e     # The walkthrough in a browser, with `npm run dev` running
```

Without the SAML connection of Acme, `npm run test:e2e` skips steps 3 to 5 and says so.

## Before you use this code for a real product

- `POST /api/signup` needs no sign-in. Add a rate limit and a bot check in front of it.
- The API keeps projects, webhook events, and revocations in memory. Use a database.
- The sample identity provider uses a public demo key. Remove its connection after the walkthrough.

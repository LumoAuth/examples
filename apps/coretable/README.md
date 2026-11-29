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
- A LumoAuth sandbox organization and an Admin API key (`lmk_...`) created at `https://app.lumoauth.dev/orgs/<org>/portal/api-keys`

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

Copy the printed environment block (`NEXT_PUBLIC_LUMOAUTH_CLIENT_ID`, `LUMOAUTH_CLIENT_ID`, `LUMOAUTH_CLIENT_SECRET`, `LUMOAUTH_SECRET`, and `SCIM_TOKEN`) into `.env`.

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

1. **Export Acme's sample IdP certificate and SHA-256 fingerprint:**
   ```bash
   docker compose exec saml-idp cat /var/www/simplesamlphp/cert/server.crt > mock-idp/idp.crt
   openssl x509 -in mock-idp/idp.crt -noout -fingerprint -sha256
   ```
2. **Add Acme SAML SSO** at `https://app.lumoauth.dev/orgs/<org>/portal/saml-idps/new`:
   - **Display name**: `Acme SAML SSO`
   - **Entity ID**: `http://localhost:8080/simplesaml/saml2/idp/metadata.php`
   - **SSO URL**: `http://localhost:8080/simplesaml/saml2/idp/SSOService.php`
   - **X.509 certificate (PEM)** and **SHA-256 fingerprint**: from step 1
   - **Allowed email domains**: `acme.test`, with **Just-in-time provisioning** and **Send people with these email domains here** turned on.
3. **(Optional) Add Globex OIDC SSO** at `https://app.lumoauth.dev/orgs/<org>/portal/oidc-idps/new` with a public `https://` issuer, callback URL `https://app.lumoauth.dev/orgs/<org>/oidc/rp/callback`, and domain `globex.test`.

## Receive webhooks locally

LumoAuth requires a public `https://` URL for persistent webhook subscriptions. For local development, set `ALLOW_UNSIGNED_WEBHOOKS=1` in `.env` and forward events with the `lumo` CLI:

```bash
lumo tunnel --to http://localhost:4000/webhooks
```

## Walkthrough

1. **Studio password sign-in & org switching:** Sign in at `http://localhost:3000` as `maya.chen@northwind-studio.test` using the password printed by `npm run seed`. Inspect the decoded `org_slug` and `org_role` claims in **How this works**, click **Test cross-org isolation** to watch Express return `403 not_your_organization`, and switch to **Acme** via the organization switcher.
2. **Acme SAML SSO:** Sign out, enter `jordan.lee@acme.test`, and authenticate at `http://localhost:8080` as `jordan` with password `password`.
3. **SCIM provisioning & role mapping:** Push Jordan (or another Acme employee) and assign the `editor` group via SCIM:
   ```bash
   npm run scim:provision
   ```
4. **Customer self-service admin portal:** Sign in as an organization administrator (for example Maya Chen in Northwind Studio), click **Open Customer Admin Portal**, and invite a colleague without a support ticket.
5. **Instant offboarding:** Deactivate Jordan via SCIM and click **Refresh session** in the browser to watch the session end immediately:
   ```bash
   npm run scim:deactivate
   ```

## Automated checks

```bash
npm run test:check   # Offline file, config, HMAC signature, and local endpoint checks
npm run test:e2e     # Live checks against your seeded LumoAuth organization
```

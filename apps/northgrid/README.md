# Northgrid — Enterprise Identity Provider Example

Northgrid shows how a company uses LumoAuth as its central identity provider across a corporate LDAP directory, a legacy SAML 2.0 ERP, and a modern Next.js OpenID Connect wiki.

## What this example demonstrates

- **Directory sign-in + MFA**: employees enter their OpenLDAP directory password, and LumoAuth checks it over LDAPS. The MFA policy of the organization then asks for a passkey or an authenticator app.
- **Cross-protocol Single Sign-On**: employees sign in once and reach both **Northgrid Wiki** (OpenID Connect + PKCE via `@lumoauth/nextjs`) and **Northgrid ERP** (SAML 2.0 signed assertions verified against live IdP Metadata XML).
- **Single logout**: signing out in the ERP sends a signed SAML `LogoutRequest` to `/orgs/<org>/saml/idp/slo`. LumoAuth ends its session and sends the Wiki an OIDC logout token, so the Wiki session ends too. In the other direction, LumoAuth sends no logout request to a SAML application. After a sign-out in the Wiki, the ERP keeps its own session for at most 15 minutes.
- **Signing key rotation with no downtime**: the Wiki and `seed/rotate-key.mjs` inspect live JWKS (`/.well-known/jwks.json`), verify token signatures by `kid`, and show both old and new signing keys overlapping during rotation.
- **Same-day leaver offboarding**: blocking an employee (`npm run leaver:deactivate`) ends sessions immediately and pushes Outbound SCIM 2.0 (`active: false`) to the ERP SCIM receiver (`/scim/v2/Users`).

## Architecture

```
Employee Browser
   ├──► Northgrid Wiki (Next.js, :3000) ──► LumoAuth OIDC + PKCE + Back-Channel Logout
   └──► Northgrid ERP  (SAML SP, :4100) ──► LumoAuth SAML 2.0 IdP (/saml/idp/sso, /slo)
                                               │
                                               ├──► OpenLDAP Directory (:636 LDAPS)
                                               ├──► JWKS Signing Keys (Rotation)
                                               └──► Outbound SCIM 2.0 ──► ERP (/scim/v2/*)
```

## Parts

| Directory | Stack | Purpose |
|---|---|---|
| `wiki/` | Next.js 16, `@lumoauth/nextjs`, `jose` | Internal wiki with OIDC SSO, Single Logout, Back-Channel Logout receiver, live JWKS key inspector, first-run configuration check, and **How this works** panel. |
| `erp-sp/` | Express 5, `xml-crypto`, `@xmldom/xmldom` | Lightweight SAML 2.0 Service Provider verifying RSA-SHA256 XML signatures against LumoAuth IdP Metadata XML (one answer for each request, with checks of audience, recipient, and expiry, plus SAML SLO), and hosting the Outbound SCIM 2.0 receiver (`/scim/v2/*`). |
| `directory/` | OpenLDAP (`osixia/openldap:1.5.0`) | Sample corporate directory seeded by `directory/users.ldif` with three fictional employees (`Ada Lindholm`, `Omar Hassan`, `Tessa Brooks`) and department groups. The container creates the read-only bind account. |
| `seed/` | Zero-dependency Node.js 20+ | `seed.mjs` (idempotent Admin API setup), `rotate-key.mjs` (JWKS key inspection and rotation watcher), and `leaver.mjs` (leaver offboarding and SCIM deactivation). |

## Quick start

### 1. Copy settings and add your LumoAuth credentials

```bash
cp .env.example .env
```

Edit `.env` and fill in:
- `LUMOAUTH_ORG_ID` — your sandbox organization slug
- `LUMOAUTH_API_KEY` — an API key created at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with scopes `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`, `admin:groups:read`, `admin:groups:write`, `admin:settings:read`, `admin:settings:write`, `admin:sessions:write`
- `ERP_PUBLIC_URL=https://<your ERP tunnel>` and `WIKI_PUBLIC_URL=https://<your Wiki tunnel>` — the addresses of two public HTTPS tunnels to ports 4100 and 3000. SAML, logout tokens, and outbound SCIM need them. Without them you can sign in to the Wiki and try the rest locally.

### 2. Seed your LumoAuth organization

```bash
npm run seed
```

Paste the printed environment lines into `.env`. They include `DEMO_PASSWORD`, the generated LumoAuth password of Ada and Omar. Running `npm run seed` again creates no duplicates.

### 3. Install dependencies and start Northgrid

```bash
npm run install:all
docker compose up -d directory
npm run dev
```

Or run the entire stack in containers with `docker compose up --build`.

### 4. Finish Portal-only enterprise connections

LumoAuth creates LDAP directories, SAML 2.0 applications, signing key rotations, and HRIS connections in the Portal (no Admin API endpoints exist for these):

1. **SAML 2.0 application (Northgrid ERP)**: open `https://app.lumoauth.dev/orgs/<org>/portal/applications/saml/create`. Enter the `ERP_ENTITY_ID`, public `https://` ACS URL (`<ERP_PUBLIC_URL>/saml/acs`), SLO URL (`<ERP_PUBLIC_URL>/saml/slo`). Paste the SP certificate from `http://localhost:4100/saml/cert.pem` and turn on **Require signed AuthnRequests**.
2. **LDAP directory**: expose OpenLDAP on a public LDAPS host with a trusted CA certificate and add it at `https://app.lumoauth.dev/orgs/<org>/portal/ldap/create` with the base DN `dc=northgrid,dc=example,dc=com`, the bind DN and password from `.env`, the user filter `(uid={username})`, and the name attribute `displayName`. Choose **Test and save**. The passwords in `directory/users.ldif` are public, so remove the directory from your organization after the walkthrough.
3. **Signing keys**: open `https://app.lumoauth.dev/orgs/<org>/portal/signing-keys` to rotate keys or bind AWS KMS, Google Cloud KMS, or Azure Key Vault.
4. **HRIS sync (optional)**: open `https://app.lumoauth.dev/orgs/<org>/portal/integrations/hris`.

## Walkthrough

Use the public addresses of the Wiki and the ERP. With `localhost`, only steps 1, 2, and 5 and the local part of step 6 work.

1. Open the Wiki and sign in as `ada.lindholm@northgrid.example.com` with `DEMO_PASSWORD`. LumoAuth asks for a second factor. **Remind me later** postpones it for 14 days.
2. Choose **Inspect decoded JWT** in **How this works** and look at its `kid`. The card **Active Signing Keys (JWKS)** marks the same key as **Signed current token**.
3. Choose **Open Northgrid ERP (SAML 2.0)**, and then **Sign in via LumoAuth (SAML 2.0)**. LumoAuth asks for no password and posts a signed assertion. The ERP shows its attributes.
4. Sign out in the ERP. LumoAuth ends its session and sends the Wiki a logout token. Reload the Wiki: it reports **Signed out via Back-Channel Logout**.
5. Run `npm run keys:watch`, and choose **Rotate** for the primary key at `https://app.lumoauth.dev/orgs/<org>/portal/signing-keys`. The script prints both keys. Refresh the Wiki: the session still works. Sign in again and compare the `kid`.
6. Run `npm run leaver:deactivate`. LumoAuth blocks Omar Hassan, ends his sessions, and sends `active: false` to the ERP. Ada sees him as **Deactivated (Leaver)** in the Wiki. His next sign-in is refused. `npm run leaver:rehire` restores him.
7. Open the Wiki in a private window and sign in as `tessa` with the password from `directory/users.ldif`. LumoAuth checks it against the directory and creates her account. Set up an authenticator app there. Her next sign-in in another browser then asks for a code.

Ada and Omar have a LumoAuth password from the seed script, so LumoAuth does not ask the directory about them.

LumoAuth pauses sign-ins from a network after several wrong passwords. Wait about 30 minutes when the sign-in page reports this. Each run of `npm run test:e2e` contains two refused sign-ins.

## Verification scripts

```bash
# Offline & local wiring check (files, LDIF, JWT JWKS crypto, SAML XML-DSig crypto, local health)
npm run test:check

# The walkthrough above in a browser, against your seeded LumoAuth organization
npm install
npx playwright install chromium
npm run test:e2e
```

## Fictional demo accounts

All names and addresses in this repository are fictional (`northgrid.example.com`):

| Employee | Directory UID | Email | Groups | Role in walkthrough |
|---|---|---|---|---|
| Ada Lindholm | `ada` | `ada.lindholm@northgrid.example.com` | `engineering`, `it-admins` | Seeded in LumoAuth, also in LDAP (tests SSO, SLO, key rotation) |
| Omar Hassan | `omar` | `omar.hassan@northgrid.example.com` | `finance` | Seeded in LumoAuth, also in LDAP (tests leaver offboarding + Outbound SCIM) |
| Tessa Brooks | `tessa` | `tessa.brooks@northgrid.example.com` | `engineering` | OpenLDAP only (tests LDAP Just-In-Time provisioning) |

# Northgrid — Enterprise Identity Provider Example

Northgrid shows how a company uses LumoAuth as its central identity provider across a corporate LDAP directory, a legacy SAML 2.0 ERP, and a modern Next.js OpenID Connect wiki.

## What this example demonstrates

- **Directory sign-in + MFA**: employees enter their OpenLDAP directory password, and LumoAuth checks it over LDAPS before enforcing the organization MFA policy (`passkey` or `totp`).
- **Cross-protocol Single Sign-On**: employees sign in once and reach both **Northgrid Wiki** (OpenID Connect + PKCE via `@lumoauth/nextjs`) and **Northgrid ERP** (SAML 2.0 signed assertions verified against live IdP Metadata XML).
- **Single Logout (SLO)**: signing out in the Wiki ends the LumoAuth session and notifies downstream apps; signing out in the ERP sends a signed SAML `LogoutRequest` to `/orgs/<org>/saml/idp/slo` and triggers OIDC Back-Channel Logout to the Wiki.
- **Zero-downtime signing key rotation & KMS**: the Wiki and `seed/rotate-key.mjs` inspect live JWKS (`/.well-known/jwks.json`), verify token signatures by `kid`, and show both old and new signing keys overlapping during rotation.
- **Same-day leaver offboarding**: HRIS sync or blocking an employee (`npm run leaver:deactivate`) ends sessions immediately and pushes Outbound SCIM 2.0 (`active: false`) to the ERP SCIM receiver (`/scim/v2/Users`).

## Architecture

```
Employee Browser
   ├──► Northgrid Wiki (Next.js, :3000) ──► LumoAuth OIDC + PKCE + Back-Channel Logout
   └──► Northgrid ERP  (SAML SP, :4100) ──► LumoAuth SAML 2.0 IdP (/saml/idp/sso, /slo)
                                               │
                                               ├──► OpenLDAP Directory (:636 LDAPS)
                                               ├──► JWKS Signing Keys (KMS / Rotation)
                                               └──► Outbound SCIM 2.0 ──► ERP (/scim/v2/*)
```

## Parts

| Directory | Stack | Purpose |
|---|---|---|
| `wiki/` | Next.js 16, `@lumoauth/nextjs`, `jose` | Internal wiki with OIDC SSO, Single Logout, Back-Channel Logout receiver, live JWKS key inspector, first-run configuration check, and **How this works** panel. |
| `erp-sp/` | Express 5, `xml-crypto`, `@xmldom/xmldom` | Lightweight SAML 2.0 Service Provider verifying RSA-SHA256 XML signatures against LumoAuth IdP Metadata XML (handling SP-initiated and unsolicited assertions plus SAML SLO), and hosting the Outbound SCIM 2.0 receiver (`/scim/v2/*`). |
| `directory/` | OpenLDAP (`osixia/openldap:1.5.0`) | Sample corporate directory seeded by `directory/users.ldif` with three fictional employees (`Ada Lindholm`, `Omar Hassan`, `Tessa Brooks`), read-only bind account, and department groups. |
| `seed/` | Zero-dependency Node.js 20+ | `seed.mjs` (idempotent Admin API setup), `rotate-key.mjs` (JWKS key inspection and rotation watcher), and `leaver.mjs` (leaver offboarding and SCIM deactivation). |

## Quick start

### 1. Copy settings and add your LumoAuth credentials

```bash
cp .env.example .env
```

Edit `.env` and fill in:
- `LUMOAUTH_ORG_ID` — your sandbox organization slug
- `LUMOAUTH_API_KEY` — an API key created at `https://app.lumoauth.dev/orgs/<org>/portal/api-keys` with scopes `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`, `admin:groups:read`, `admin:groups:write`, `admin:settings:read`, `admin:settings:write`
- *(Optional for live SAML & Outbound SCIM from hosted LumoAuth)* `ERP_PUBLIC_URL=https://<your-https-tunnel>` and `WIKI_PUBLIC_URL=https://<your-wiki-tunnel>`

### 2. Seed your LumoAuth organization

```bash
npm run seed
```

Paste the printed environment lines into `.env`. Running `npm run seed` again creates no duplicates.

### 3. Install dependencies and start Northgrid

```bash
npm run install:all
docker compose up -d directory
npm run dev
```

Or run the entire stack in containers with `docker compose up --build`.

### 4. Finish Portal-only enterprise connections

LumoAuth creates LDAP directories, SAML 2.0 applications, signing key rotations, and HRIS connections in the Portal (no Admin API endpoints exist for these):

1. **SAML 2.0 application (Northgrid ERP)**: open `https://app.lumoauth.dev/orgs/<org>/portal/applications/saml/create`. Enter the `ERP_ENTITY_ID`, public `https://` ACS URL (`<ERP_PUBLIC_URL>/saml/acs`), SLO URL (`<ERP_PUBLIC_URL>/saml/slo`), and paste the SP certificate from `http://localhost:4100/saml/cert.pem`.
2. **LDAP directory**: expose OpenLDAP on a public LDAPS host with a trusted CA certificate and add it at `https://app.lumoauth.dev/orgs/<org>/portal/ldap/create` using `dc=northgrid,dc=example,dc=com`, `(uid={username})`, and attributes `uid`, `mail`, `displayName`, `givenName`, `sn`.
3. **Signing keys**: open `https://app.lumoauth.dev/orgs/<org>/portal/signing-keys` to rotate keys or bind AWS KMS, Google Cloud KMS, or Azure Key Vault.
4. **HRIS sync (optional)**: open `https://app.lumoauth.dev/orgs/<org>/portal/integrations/hris`.

## Walkthrough

1. Open **Northgrid Wiki** at `http://localhost:3000` and sign in as `ada.lindholm@northgrid.example.com` (or as `tessa` against LDAP to test Just-In-Time provisioning).
2. Inspect the decoded JWT access token and its `header.kid` in **How this works**, and check the **Active Signing Keys (JWKS)** card.
3. Click **Open Northgrid ERP (SAML 2.0)** (`http://localhost:4100`) and click **Sign in via LumoAuth (SAML 2.0)**. LumoAuth reuses your session with no second password prompt and posts a signed SAML assertion displaying your decoded attributes.
4. Click **Sign out everywhere (SLO)** in the Wiki or the ERP to end the LumoAuth session across applications.
5. Run `npm run keys:watch`, click **Rotate** on the primary key in `https://app.lumoauth.dev/orgs/<org>/portal/signing-keys`, and watch both keys appear in JWKS with zero downtime. Refresh the Wiki to see the overlap badge, then sign in again and compare the new `kid`.
6. Run `npm run leaver:deactivate` to block Omar Hassan in LumoAuth and push SCIM `active: false` to Northgrid ERP. Open the ERP to see Omar marked **Deactivated (Leaver)**. Restore him with `npm run leaver:rehire`.

## Verification scripts

```bash
# Offline & local wiring check (files, LDIF, JWT JWKS crypto, SAML XML-DSig crypto, local health)
npm run test:check

# Live verification against your seeded LumoAuth organization
npm run test:e2e
```

## Fictional demo accounts

All names and addresses in this repository are fictional (`northgrid.example.com`):

| Employee | Directory UID | Email | Groups | Role in walkthrough |
|---|---|---|---|---|
| Ada Lindholm | `ada` | `ada.lindholm@northgrid.example.com` | `engineering`, `it-admins` | Seeded in LumoAuth + LDAP (tests SSO, SLO, key rotation, LDAP link) |
| Omar Hassan | `omar` | `omar.hassan@northgrid.example.com` | `finance` | Seeded in LumoAuth + LDAP (tests leaver offboarding + Outbound SCIM) |
| Tessa Brooks | `tessa` | `tessa.brooks@northgrid.example.com` | `engineering` | OpenLDAP only (tests LDAP Just-In-Time provisioning) |

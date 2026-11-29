# Carepoint

A clinical records portal for the fictional **Northwind General Hospital** where LumoAuth evaluates care-team, shift, and hospital-network attributes on every read and write. In an emergency, a clinician can break the glass after a fresh second-factor check (RFC 9470), while the privacy officer receives an immediate signed webhook, inspects SIEM logs, drafts new policies from plain language, and processes GDPR Art. 15 exports and Art. 17 erasures.

## Architecture

- **Clinical Portal (`web/`)** — Next.js (`@lumoauth/nextjs`) web application with:
  - Server-side OAuth BFF sign-in (`/api/auth/[...lumoauth]`) and RFC 9470 MFA step-up (`/api/auth/step-up`).
  - Patient records workspace with live bulk ABAC decisions, shift toggle (`user.on_shift`), and network zone switch (`hospital` / `external`).
  - Patient record detail page with an Attribute Deny Explainer naming the exact failing attribute(s) on 403 and a Break-Glass modal.
  - Privacy Officer & GDPR console (`/privacy`) with verified break-glass webhook deliveries, LumoAuth audit logs, plain-language ABAC policy drafting and review, and GDPR Art. 15 export & Art. 17 erasure controls.
  - First-run `ConfigCheck` guard and interactive `HowThisWorks` panel showing live requests, HTTP statuses, decoded JWT claims, and docs links.
- **Clinical Records API (`api/`)** — FastAPI (`lumoauth[verify,fastapi]`) service that:
  - Verifies LumoAuth JWT access tokens locally against the organization JWKS (`require_access_token`).
  - Calls LumoAuth ABAC (`POST /abac/check` and `POST /abac/check-bulk`) with environment attributes (`network_zone`, `break_glass_active`) on every read and write.
  - Enforces RFC 9470 fresh MFA (`acr` + `auth_time`) before issuing a 1-hour read-only break-glass grant, dispatching a signed HMAC-SHA256 webhook to `/api/webhooks/break-glass` and an OTLP/HTTP log record to the local OpenTelemetry Collector.
  - Provides plain-language ABAC policy drafting (`POST /api/policies/propose` + `POST /api/policies/apply`) and GDPR Data Subject Request endpoints (`POST /api/gdpr/patients/{id}/export` and `/erase`).
- **Local SIEM Collector (`otel-collector.yaml` & `compose.yaml`)** — OpenTelemetry Collector receiving OTLP/HTTP JSON logs on port `4318`.

## Prerequisites

- Node.js 20+ and npm
- Python 3.11+ (`pip install -r api/requirements.txt`)
- A LumoAuth organization — create it in the **EU region** (`https://eu.app.lumoauth.dev`) for EU data residency
- An organization Admin API key (`lmk_...`) created at `https://eu.app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with scopes:
  - `admin:abac:read`, `admin:abac:write`
  - `admin:clients:read`, `admin:clients:write`
  - `admin:users:read`, `admin:users:write`
  - `admin:settings:read`, `admin:settings:write`
  - `admin:webhooks:read`, `admin:webhooks:write`
  - `admin:audit:read`

Check that your plan includes fine-grained authorization and SIEM log export in the [LumoAuth plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/carepoint
cp .env.example .env
```

1. Edit `.env` and fill in `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` (and `LUMOAUTH_URL=https://eu.app.lumoauth.dev` for EU residency).
2. Run the idempotent seed script:

   ```bash
   npm run seed
   ```

   Paste the printed values into `.env`. Running `npm run seed` a second time creates no duplicates.
3. Install dependencies for the root runner, FastAPI service, and Next.js portal:

   ```bash
   npm install
   pip install -r api/requirements.txt
   npm --prefix web install
   ```

4. Start the Records API (`http://localhost:8000`) and Clinical Portal (`http://localhost:3000`):

   ```bash
   npm run dev
   ```

   Or start the API, portal, and OpenTelemetry Collector together with Docker Compose:

   ```bash
   docker compose up --build
   ```

## Walkthrough

1. Open `http://localhost:3000` and sign in through LumoAuth. If your account does not yet have ABAC attributes stored, select **Initialize clinical attributes** once so LumoAuth stores `department`, `care_team`, `on_shift`, `break_glass_eligible`, and the three sample patient records' attributes (`pat-1001`, `pat-1002`, `pat-2001`).
2. Open **Sofia Lindqvist** (`pat-1001`) while on shift (`user.on_shift=true`) and on the `hospital` network. Confirm that LumoAuth allows the read and lets you save a progress note.
3. Select **End shift (set on_shift=false)** on the dashboard (or switch the network zone to `external`), open `pat-1001` again, and read the 403 Attribute Deny Explainer naming the exact failing attribute.
4. Click **Break glass (emergency override)**, enter a clinical justification, complete the RFC 9470 second-factor step-up challenge at LumoAuth if prompted, and verify 1-hour read-only access unlocks. Notice that `pat-1002` (under `resource.legal_hold=true`) remains denied even during break-glass because deny policies override allow policies.
5. Open **Privacy & GDPR console** (`/privacy`) to inspect the break-glass override, the HMAC-verified webhook alert, and the LumoAuth audit log. Draft a new ABAC policy in plain language, review the preview, and apply it.
6. Select **Export data (Art. 15)** for Sofia Lindqvist (`pat-1001`) to download her combined clinical record, emergency access history, LumoAuth profile, and audit entries. Test **Erase (Art. 17)** on `pat-1001` (and observe Art. 17(3)(e) legal-hold protection on `pat-1002`).

## Automated verification

```bash
# Static manifest, file, and local probe check (works without live credentials)
npm run test:e2e:check

# Full live verification against your seeded LumoAuth organization
npm run test:e2e
```

# Kinocast

A 10-foot living-room streaming app built with LumoAuth. The TV displays a short pairing code and QR code, the viewer signs in on a phone, rotating refresh tokens keep the TV signed in, Zanzibar relationships control household profiles, and OIDC Back-Channel Logout signs the TV out immediately when the owner removes it.

## Architecture

- **`tv-app/` (React + Vite + TypeScript, `@lumoauth/client`)**: 10-foot TV UI that calls `AuthModule.deviceAuthorization()` and `AuthModule.pollDeviceToken()` (RFC 8628), stores and rotates refresh tokens with `LumoAuthSession`, picks household profiles, plays sample films, and listens to a live Server-Sent Events stream for instant remote sign-out. Includes a first-run configuration check (`ConfigCheck.tsx`) and an interactive **How this works** inspector (`HowThisWorks.tsx`).
- **`api/` (Express 5, `@lumoauth/express`, `jose`)**: Streaming and logout backend that verifies TV JWT access tokens against the organization's JWKS, checks `household` and `profile` Zanzibar relationships with `LumoAuthBackend.zanzibar`, exposes `POST /auth/backchannel-logout` for OIDC Back-Channel Logout 1.0 tokens, and streams live logout events over SSE.
- **`seed/` (Node.js 20+, zero dependencies)**: Idempotent Admin API seed script that creates the public TV application (`urn:ietf:params:oauth:grant-type:device_code` + `refresh_token` + JWT access tokens), optionally registers Google social sign-in, creates the fictional household accounts (Maya Chen and Noah Rivera), and writes `seed/zanzibar-blueprint.json` for the two Zanzibar namespaces and five tuples.
- **`e2e/walkthrough.mjs`**: Automated verification script supporting `--check` mode (offline structure, manifest, and cryptographic back-channel logout self-test) and live mode against your sandbox organization.

## Prerequisites

- Node.js 20 or later
- A LumoAuth sandbox organization
- An organization API key (`lmk_...`) created at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with:
  - Seed scopes: `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`, `admin:social:read`, `admin:social:write`
  - Runtime scopes: `authz:check` (from an admin holding `policies.view`), `admin:sessions:read`, `admin:sessions:write`

## Setup and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/kinocast
cp .env.example .env
```

1. Open `.env` and fill in `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY`.
   - Optional: set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to turn on "Sign in with Google" on the phone activation page.
   - Optional: set `BACKCHANNEL_LOGOUT_URI=https://<your-tunnel>/auth/backchannel-logout` (using `lumo tunnel 4100` or another HTTPS tunnel) so LumoAuth pushes live back-channel logout tokens to your local Express API.
2. Run the idempotent seed script and paste the printed values into `.env`:

   ```bash
   npm run seed
   ```

3. Add the two Zanzibar namespaces (`household` and `profile`) and five initial tuples from `seed/zanzibar-blueprint.json` in the portal:
   - Namespaces: `https://app.lumoauth.dev/orgs/<org>/portal/zanzibar/namespaces/create`
   - Tuples: `https://app.lumoauth.dev/orgs/<org>/portal/zanzibar/tuples/create`
4. Install dependencies and start both services:

   ```bash
   npm run install:all
   npm run dev
   ```

   Or start both services with Docker Compose:

   ```bash
   docker compose up --build
   ```

- TV app: `http://localhost:5174`
- Streaming API: `http://localhost:4100` (health check at `http://localhost:4100/health`, back-channel logout receiver at `POST http://localhost:4100/auth/backchannel-logout`)

## Walkthrough

1. Open `http://localhost:5174` in one window (the TV). It requests a device code and displays the large 8-character user code and QR code.
2. Click **Open phone activation page** (or scan the QR code on a phone) to open LumoAuth's hosted `/oauth/device` page in a second window. Sign in as Maya Chen (`maya.chen@example.com`) or with Google and approve the code.
3. Watch the TV's next poll receive tokens in **How this works**, open **Who's watching?**, and inspect the live Zanzibar checks for `household:northwind-home` and the three profiles.
4. Pick **Living Room** or **Maya's Cinema**, start a film, and click **Rotate refresh token** to watch `@lumoauth/client` exchange the refresh token for a fresh access token and a rotated refresh token.
5. Sign in as Noah Rivera (`noah.rivera@example.com`) and select **Maya's Cinema** to observe LumoAuth Zanzibar return `403 relationship_denied`, while **Living Room** and **Kids Corner** open normally through household membership.
6. Remove the TV from **Connected TVs** or sign out on LumoAuth's account page (`https://app.lumoauth.dev/account/sessions`). Watch the streaming API invalidate the session and push a live logout event over SSE so playback stops immediately.

## Verify

```bash
# Offline structural, manifest, and cryptographic back-channel logout check:
npm run check

# Live check against your seeded LumoAuth organization:
npm run test:e2e
```

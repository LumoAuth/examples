# Kinocast

A streaming app for a TV. The TV shows a short code and a QR code, and the viewer signs in on a phone. Rotating refresh tokens keep the TV signed in. Relationships decide which profiles each family member may open. The household owner can remove a TV from the TV itself or from a phone, and the removed TV signs out within seconds.

## Parts

- **`tv-app/`** (React, Vite, TypeScript, `@lumoauth/client`): the TV. It uses `AuthModule.deviceAuthorization()` and `AuthModule.pollDeviceToken()` (RFC 8628), and it stores and rotates tokens with `LumoAuthSession`. It also has the first-run settings check and the **How this works** panel.
- **`api/`** (Express 5, `@lumoauth/express`, `jose`): the streaming API.
  - `src/server.mjs` verifies the access token of the TV, checks the `household` and `profile` relationships, and asks LumoAuth every 10 seconds whether the token of each connected TV still works.
  - `src/household.mjs` is the page for a phone at `/household`. People sign in there with the authorization code flow, see the TVs, and remove one.
  - `src/logout.mjs` verifies OIDC Back-Channel Logout tokens and sends the `logout` event to a TV over Server-Sent Events.
- **`seed/`** (Node.js, no dependencies): creates the two applications and the two accounts, and prints the relationships that you add in the portal.
- **`e2e/`**: `walkthrough.mjs --check` runs offline. Without `--check`, it plays the whole walkthrough in two browsers.

## Before you start

- Node.js 20 or later
- A LumoAuth organization for testing
- An organization API key (`lmk_...`) from `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys` with these scopes:
  - for the seed script: `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`, `admin:social:read`, `admin:social:write`
  - for the API: `authz:check` and `admin:sessions:write`. The administrator who creates the key needs the `policies.view` permission.

## Set up and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/kinocast
cp .env.example .env
```

1. Set `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` in `.env`. Set `LUMOAUTH_URL` too if your organization is in the EU region.
2. Run the seed script, and copy the values that it prints into `.env`:

   ```bash
   npm run seed
   ```

   Copy `DEMO_USER_PASSWORD` too. It is the password of both accounts.
3. Add the relationships in the portal. The seed script prints the links, the two schemas and the five tuples.
   - **Access control > Relationships > Namespaces**: create `household` and `profile`. For each one, open **Schema JSON** and replace the text with the printed schema.
   - **Tuples**: add the five tuples. Leave **User relation** empty.
   - Run `npm run seed` again. It reports that the namespaces and tuples are in place.
4. Install the dependencies and start both services:

   ```bash
   npm run install:all
   npm run dev
   ```

   Or start them with Docker Compose:

   ```bash
   docker compose up --build
   ```

| Address | What it is |
|---|---|
| `http://localhost:5174` | The TV |
| `http://localhost:4100/household` | The page for a phone |
| `http://localhost:4100/health` | Health and missing settings |

### Optional settings

- **Back-channel logout for the phone page.** LumoAuth sends logout tokens to public `https://` addresses only. Expose port `4100` with an HTTPS tunnel, set `BACKCHANNEL_LOGOUT_URI=https://<address>/auth/backchannel-logout`, run `npm run seed` again, and restart. Everything else works without it.
- **Google sign-in on the phone.** Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and run `npm run seed` again.

## Walkthrough

1. Open `http://localhost:5174`. The TV shows a code and a QR code, and it polls LumoAuth every 5 seconds.
2. Click **Open phone activation page**. Sign in as `maya.chen@example.com` with `DEMO_USER_PASSWORD`, and click **Authorize**. The TV signs in at its next poll. With **Deny**, the TV shows "The request was denied".
3. Read **How this works**: the poll with `authorization_pending`, the token response, the decoded access token, and one check for each profile. Maya may open all three.
4. Open **Living Room**, start a film, and click **Rotate refresh token**.
5. Open `http://localhost:5174` in a private window: this is a second TV. Pair it as `noah.rivera@example.com`. **Maya's Cinema** answers that access is denied, and the two shared profiles open.
6. Open `http://localhost:4100/household` and sign in as Maya. Click **Remove this TV** for Noah's TV. It signs out at once, and Maya's film keeps playing.
7. Open **Authorized apps** in Maya's LumoAuth account (`/account/consents`), and click **Remove access** for **Kinocast Living Room TV**. Her TV signs out within about 10 seconds.

Sign-out on the phone alone does not sign the TV out. **Sign out of all other devices** in the LumoAuth account ends both.

## Verify

```bash
# Offline: files, app.json, and the verifier of logout tokens
npm run check

# The walkthrough above in two browsers, with `npm run dev` running in another terminal
npm install
npx playwright install chromium
npm run test:e2e
```

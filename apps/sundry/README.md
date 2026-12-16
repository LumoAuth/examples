# Sundry

A retail storefront and orders API where a guest puts an electric kettle in a basket, checks out with a single-use magic link, links the order without filling out a registration form, answers one profile question on each later visit, upgrades to a passkey, and gets a second factor only when a sign-in looks risky.

## Architecture

- **`web/` (Next.js + `@lumoauth/nextjs`)**: Storefront catalogue (Electric Kettle, Stoneware Mug, Burr Grinder), shopping basket, email-first magic-link and social checkout, customer account page showing progressive-profiling traits (`self_full_name`, `self_phone_number`) and passkey enrollment, first-run configuration check (`ConfigCheck`), and live `HowThisWorks` token inspector.
- **`api/` (Express 5 + `@lumoauth/express`)**: Orders service that provisions passwordless shopper accounts during guest checkout, verifies Bearer access tokens via `LumoAuthBackend` to link guest orders to customer `sub` IDs, receives and verifies HMAC-SHA256 LumoAuth webhooks (`user.created`, `user.login`), forwards clean payloads to analytics/CRM, and includes a sandbox-only abuse simulator (`src/abuse-sim.mjs`).
- **`seed/`**: Zero-dependency idempotent Node.js script that configures the organization, OAuth application, branding, magic-link email template, passkeys, risk-based MFA policy, progressive-profiling rules, custom user traits, optional Google social provider, and optional webhook.

## Quick start

1. Install dependencies for both parts:

   ```bash
   npm run install:all
   ```

2. Create `.env` from `.env.example` and fill in `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY`:

   ```bash
   cp .env.example .env
   ```

   Create an API key in your sandbox organization at:
   `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`

   Required API key scopes:
   `admin:settings:read`, `admin:settings:write`, `admin:clients:read`, `admin:clients:write`, `admin:users:read`, `admin:users:write`, `admin:social:read`, `admin:social:write`, `admin:webhooks:read`, `admin:webhooks:write`, `admin:abac:read`, `admin:abac:write`.

3. Seed your sandbox organization (safe to run more than once):

   ```bash
   npm run seed
   ```

   Copy the printed `NEXT_PUBLIC_LUMOAUTH_*`, `LUMOAUTH_CLIENT_ID`, `LUMOAUTH_CLIENT_SECRET`, and `LUMOAUTH_SECRET` values into `.env`.

4. Webhooks are optional. LumoAuth sends them only to a public `https://` address. Open a public HTTPS tunnel to port 4100, set `WEBHOOK_URL=https://<tunnel host>/webhooks/lumoauth` in `.env`, run `npm run seed` again, and copy the printed `LUMOAUTH_WEBHOOK_SECRET` into `.env`. The Orders API refuses every delivery without a valid signature.

5. Start the storefront (`http://localhost:3000`) and the orders API (`http://localhost:4100`):

   ```bash
   npm run dev
   ```

   Or run both services with Docker Compose:

   ```bash
   docker compose up --build
   ```

## Walkthrough

1. Open `http://localhost:3000`, add the **Electric Kettle** ($89.00) to your basket, and go to **Checkout**.
2. Type an address of your own mailbox and choose **Continue with email**, and then **Place order & email sign-in link**. **How this works** records each request.
3. Open the link from the email in the same browser and choose **Sign in**. LumoAuth asks once for your consent. Back on `/checkout`, the order belongs to your new account. A second use of the link is refused.
4. Choose **Add a passkey**. On the LumoAuth page, choose **Add a sign-in method**, and then **Passkey**. LumoAuth also gives you recovery codes.
5. Open `/account`. It lists your order and, with webhooks, your own marketing events.
6. Choose **Sign out to trigger next sign-in milestone** and sign in with the passkey. LumoAuth asks for your full name. The third sign-in asks for a phone number. `/account` then shows `self_full_name` and `self_phone_number`.
7. Turn on the adaptive security engine at `https://app.lumoauth.dev/orgs/<org>/portal/settings/adaptive-auth`, and set **Medium risk threshold** to 30. Check out with another address in another browser. LumoAuth asks for a code from a second email. The next sign-in from that browser needs none. A new browser alone scores 30, so the default threshold of 50 does not ask.
8. Run the abuse script against your sandbox organization. It sends 5 link requests and up to 25 email checks, and stops at `429 rate_limited`:

   ```bash
   SANDBOX_ABUSE_OK=1 npm run abuse:sim
   ```

9. Enter the keys of your CAPTCHA provider at `https://app.lumoauth.dev/orgs/<org>/portal/integrations/captcha`, and turn on the `magic_link` placement. Run the script again: each link request answers `400 captcha_required`. The checkout then sends shoppers to the sign-in page of LumoAuth, which shows the check.

The profile questions and the CAPTCHA apply to the whole organization, so its administrators meet them too.

## Checks

```bash
# Offline: files, guest checkout, webhook signatures, forwarding
npm run test:e2e:check

# Steps 1 to 6 in a browser, against your organization. Start `npm run dev` first.
npm install
npx playwright install chromium
SHOPPER_EMAIL=you+sundry1@your-domain.example npm run test:e2e
```

The second script waits for the link from the email. Use a new address for each run, because LumoAuth asks each profile question once.

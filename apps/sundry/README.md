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

4. Optional portal-only security settings before testing risk and bot flows:
   - **Adaptive security engine**: turn on the engine and review signals at `https://app.lumoauth.dev/orgs/<org>/portal/settings/adaptive-auth`.
   - **CAPTCHA & bot protection**: configure Cloudflare Turnstile, hCaptcha, or reCAPTCHA Enterprise for the `magic_link` and `login` placements at `https://app.lumoauth.dev/orgs/<org>/portal/integrations/captcha`.

5. Start the storefront (`http://localhost:3000`) and the orders API (`http://localhost:4100`):

   ```bash
   npm run dev
   ```

   Or run both services with Docker Compose:

   ```bash
   docker compose up --build
   ```

6. Optional local webhook forwarding with the `lumo` CLI:

   ```bash
   ALLOW_UNSIGNED_WEBHOOKS=1 lumo tunnel \
     --forward http://localhost:4100/webhooks/lumoauth \
     --events user.created,user.login
   ```

## Walkthrough

1. Open `http://localhost:3000`, add the **Electric Kettle** ($89.00) to your basket, and go to **Checkout**.
2. Type an email address in the email-first card. Watch the **How this works** panel record `POST /oauth/check-email`, `POST /api/orders/guest`, and `POST /oauth/magic-link`.
3. Open the Sundry-branded magic link in your inbox, confirm on LumoAuth, and return to `/checkout` to see the guest order linked to your LumoAuth `sub` and inspect the decoded JWT access token.
4. Open `/account` to see your linked orders, forwarded marketing/CRM webhook events, and the passkey enrollment prompt.
5. Sign out and sign in a second and third time to answer the progressive-profiling prompts (`full_name` on login 2, `phone_number` on login 3), then confirm both `self_full_name` and `self_phone_number` appear on `/account`.
6. Test CAPTCHA and rate-limit enforcement against your sandbox organization:

   ```bash
   SANDBOX_ABUSE_OK=1 npm run abuse:sim
   ```

7. Run the automated verification suite:

   ```bash
   npm run test:e2e:check   # Offline & local Express route/webhook verification
   npm run test:e2e         # Live wiring check against .env + running services
   ```

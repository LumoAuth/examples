# Brightpay

Brightpay is a consumer bill-payment application built to the FAPI 2.0 Advanced security profile on LumoAuth. Every web sign-in pushes a signed request object from the server, authenticates with a registered key instead of a client secret, verifies a signed authorization response, and binds access tokens to a DPoP key. High-value bills trigger an RFC 9470 step-up challenge for a fresh second factor. A separate call-centre console starts payments that the customer approves on their own device, with OpenID CIBA.

## Architecture

| Part | Folder | Stack | Job |
|---|---|---|---|
| Web app | `web/` | Vue 3, Vite, TypeScript, `@lumoauth/client` | Bill payment UI, DPoP attack tester, guard for missing settings, and the interactive "How this works" panel. |
| Payments API | `payments-api/` | Go `net/http`, `github.com/lumoauth/lumo-auth-go` | FAPI 2.0 BFF (PAR, ES256 JAR, JARM, `private_key_jwt`, introspection, revocation) and DPoP-protected resource server with RFC 9470 step-up. |
| Call-centre console | `console/` | Go `net/http`, `html/template`, `github.com/lumoauth/lumo-auth-go` | Starts OpenID CIBA payments, polls for the customer's answer, and settles approved payments. |
| SIEM Collector | `otel-collector.yaml` | OpenTelemetry Collector | Receives OTLP/HTTP audit logs on port `4318` when registered as a log sink in the LumoAuth portal. |

## Before you run it

- Check that your plan includes the FAPI 2.0 profile, backchannel authentication (CIBA), and SIEM log export in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).
- Install Docker with Compose, and Node.js 20 or later for the seed script.
- Create a sandbox organization in LumoAuth, and an API key under **Developer tools**, **API keys** with these scopes: `admin:clients:read`, `admin:clients:write`, `admin:permissions:read`, `admin:permissions:write`, `admin:users:read`, `admin:users:write`, `admin:settings:read`, `admin:settings:write` and `admin:audit:read`. Add `admin:webhooks:read` and `admin:webhooks:write` when you set `SIEM_WEBHOOK_URL`.
- Have an authenticator app ready. You add it to the customer account during the first large payment.
- Use a sandbox organization: the seed script changes its MFA policy, and makes DPoP nonces mandatory for all its applications.

## Run it

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/brightpay
cp .env.example .env
# Fill in LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env
npm run seed
# Copy the printed values into .env, and note the password of the customer
npm run dev          # starts the parts with Docker Compose
```

`npm run seed` prints the password of `maya.chen@example.com` once. `npm run seed -- --new-password` sets a new one, and `npm run seed -- --new-secret` makes a new secret for the call-centre application. A second run without these options changes nothing.

Open:

- **Customer Web App:** `http://localhost:5173`
- **Payments API:** `http://localhost:8080/healthz`
- **Call-Centre Console (CIBA):** `http://localhost:8082`

To run the checks:

```bash
npm run test:check                # checks the files and, when they run, the local services
npm install                       # installs Playwright for the next command
npx playwright install chromium
npm run test:e2e                  # runs the walkthrough below in a browser
```

`npm run test:e2e` needs the running application. It creates a customer of its own and deletes that customer at the end.

## Walkthrough

1. **Pay a small bill ($85 to Acme Utilities).** Open `http://localhost:5173` and select **Sign in with FAPI 2.0**. Sign in as `maya.chen@example.com` with the printed password, and select **Authorize**. Submit the $85 bill. The **How this works** panel shows the pushed request (`request_uri`), the signed request object, the JARM check, and the thumbprint of the DPoP key (`cnf_jkt`).
2. **Replay a stolen token.** Select **Copy curl command** on the **DPoP sender-constraint & replay test** card, and run the command in a terminal. Then select **Run DPoP attack tests**. The Payments API answers `401` to a plain `Bearer` token, to a replayed proof, and to a proof signed by another key.
3. **Pay a large bill ($1,250 to Contoso Mortgage).** Select **Large bill ($1,250)** and submit. The Payments API answers `401 insufficient_user_authentication` with `acr_values="urn:lumoauth:acr:mfa"` and `max_age="300"`. Select **Complete MFA step-up & retry payment**. The first time, LumoAuth shows **Secure your account**: add your authenticator app there. The browser returns, and the payment settles.
4. **Approve a call-centre payment.** Open `http://localhost:8082` and select **Ask the customer to approve**. LumoAuth asks the customer in the LumoAuth app, when the customer has set it up, and by email in the other case. The customer can also open the **Sign-in requests** page, which the console links to. Open it in the browser where Maya is signed in, compare the message, and select **Approve** within two minutes. The console settles the payment, and **Sync ledger** shows it in the web app. Repeat with **Deny**: nothing is paid.

A payment above $500 settles without a challenge when the sign-in already had a second factor and is less than 300 seconds old. After that time, Brightpay ends the LumoAuth session and asks the customer to sign in again.

## Limits

- The console has no sign-in for the representatives. Compose publishes every port on this computer only. Put your own staff sign-in in front of the console before you use this pattern.
- The token of an approved CIBA request names the customer and the application. It does not carry the amount. The console writes the message from the same payment that it settles, and the Payments API accepts each token once.
- Sessions, payments and traces are in memory. A restart removes them.

## SIEM log export

You manage SIEM log sinks in the LumoAuth portal. There is no Admin API for them.

1. Expose the OpenTelemetry Collector (`localhost:4318`) behind a public HTTPS address.
2. Open `https://app.lumoauth.dev/orgs/<org>/portal/integrations/log-sinks` and select **OpenTelemetry (OTLP/HTTP)**.
3. Enter a display name and the HTTPS address, turn on **Enable this sink**, and select **Create sink**.
4. Sign in or pay a bill, and read the audit records with `docker compose logs -f otel-collector`.

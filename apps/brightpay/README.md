# Brightpay

Brightpay is a consumer bill-payment application built to the FAPI 2.0 Advanced security profile on LumoAuth. Every web sign-in pushes a signed request object from the server, authenticates with a registered key instead of a client secret, verifies a signed authorization response, and binds access tokens to a DPoP key. High-value bills trigger an RFC 9470 step-up challenge for a fresh second factor, and a separate call-centre console starts phone-approved payments with OpenID CIBA.

## Architecture

| Part | Folder | Stack | Job |
|---|---|---|---|
| Web app | `web/` | Vue 3, Vite, TypeScript, `@lumoauth/client` | Bill payment UI, DPoP attack tester, missing-config guard, and the interactive "How this works" panel. |
| Payments API | `payments-api/` | Go `net/http`, `github.com/lumoauth/lumo-auth-go` | FAPI 2.0 BFF (PAR, ES256 JAR, JARM, `private_key_jwt`, introspection, revocation) and DPoP-protected resource server with RFC 9470 step-up. |
| Call-centre console | `console/` | Go `net/http`, `html/template`, `github.com/lumoauth/lumo-auth-go` | Initiates OpenID CIBA backchannel payments, polls for customer phone approval, and settles approved payments. |
| SIEM Collector | `otel-collector.yaml` | OpenTelemetry Collector | Receives OTLP/HTTP audit logs on port `4318` when registered as a log sink in the LumoAuth portal. |

## Before you run it

- Check that your plan includes the FAPI 2.0 profile, backchannel authentication (CIBA), and SIEM log export in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).
- Create a sandbox organization in LumoAuth and an Admin API key with `admin:clients:read`, `admin:clients:write`, `admin:scopes:read`, `admin:scopes:write`, `admin:users:read`, `admin:users:write`, `admin:policies:read`, `admin:policies:write`, `admin:settings:read`, `admin:settings:write`, `admin:audit-logs:read`, and `admin:webhooks:read`/`write`.
- Enroll a second factor (passkey, authenticator app, or push) and the LumoAuth mobile app on your customer account (`maya.chen@example.com` by default) so you can complete RFC 9470 step-up challenges and approve CIBA phone requests.

## Run it

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/brightpay
cp .env.example .env
# Fill in LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env
npm run seed
# Copy the printed FAPI_CLIENT_ID, FAPI_CLIENT_KEY_ID, CIBA_CLIENT_ID, and CIBA_CLIENT_SECRET into .env
npm run dev
```

Open:

- **Customer Web App:** `http://localhost:5173`
- **Payments API:** `http://localhost:8080/healthz`
- **Call-Centre Console (CIBA):** `http://localhost:8082`

To verify configuration and live organization setup:

```bash
npm run test:check   # validates files and local HTTP endpoints
npm run test:e2e     # validates live FAPI 2.0, CIBA, adaptive MFA, and PAR enforcement
```

## Walkthrough

1. **Pay a small bill ($85 to Acme Utilities):** Open `http://localhost:5173`, select **Sign in with FAPI 2.0**, submit the $85 bill, and read the pushed request (`request_uri`), signed request object, JARM verification, and DPoP key thumbprint (`cnf.jkt`) in the **How this works** panel.
2. **Replay a stolen token:** Copy the `curl` command from the **DPoP sender-constraint & replay test** card (or select **Run DPoP attack tests**). The Payments API refuses plain `Bearer` tokens, replayed DPoP proofs (`jti`), and proofs signed by another key with HTTP `401`.
3. **Pay a large bill ($1,250 to Contoso Mortgage):** Select the $1,250 preset and submit. The Payments API answers `401 insufficient_user_authentication` with `acr_values="urn:lumoauth:acr:mfa"` and `max_age="300"`. Complete the MFA step-up prompt and watch the retried payment settle.
4. **Approve a call-centre payment on the phone:** Open `http://localhost:8082`, send a CIBA payment for `maya.chen@example.com`, read the binding message, and approve it in the LumoAuth mobile app. The console receives the token, settles the payment, and the new CIBA entry appears in the web app ledger.

## SIEM log export

SIEM log sinks are managed in the LumoAuth portal rather than the Admin API:

1. Expose the bundled OpenTelemetry Collector (`localhost:4318`) behind a public HTTPS reverse proxy.
2. Open `https://app.lumoauth.dev/orgs/<org>/portal/integrations/log-sinks` and add an **OpenTelemetry (OTLP/HTTP)** sink pointing to that HTTPS address.
3. Trigger a sign-in or payment and inspect the structured audit records printed by the `otel-collector` container.

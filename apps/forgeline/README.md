# Forgeline — Internal Developer Platform (Northwind Labs)

Forgeline is an internal developer platform built with LumoAuth. A developer signs in from a Go command-line tool (`forge`) with a device code, runs `forge deploy staging` or `forge deploy production`, and watches their identity travel through a gateway and three backend services in Go, Python, and Node.js. A nightly cleanup job runs with its own machine-to-machine credentials and one scope (`builds:prune`). A CI workflow applies Forgeline's scopes, permissions, and roles to a temporary sandbox organization.

## Architecture

```
forge (Go CLI)
  ├─ Device flow (RFC 8628) + refresh tokens ──► LumoAuth
  ├─ POST /v1/deploy (Bearer token) ───────────► gateway (Go :4100)
  │                                               ├─ JWT local JWKS verify or RFC 7662 opaque introspection
  │                                               ├─ RFC 8693 exchange -> resource=build-service
  │                                               └─ POST /v1/builds ──► build-service (Go :4101)
  │                                                                       ├─ Verify aud=build-service, scope=builds:run
  │                                                                       ├─ RFC 8693 exchange -> resource=artifact-service
  │                                                                       └─ POST /v1/artifacts ──► artifact-service (FastAPI :4102)
  │                                                                                                  ├─ Verify aud=artifact-service, scope=artifacts:publish
  │                                                                                                  ├─ RFC 8693 exchange -> resource=deploy-service
  │                                                                                                  └─ POST /v1/deployments ──► deploy-service (Express :4103)
  │                                                                                                                               ├─ Verify aud=deploy-service, scope=deployments:write
  │                                                                                                                               └─ RBAC check: deploy.staging / deploy.production
  └─ forge cleanup (client_credentials, builds:prune) ──► gateway ──► build-service (/v1/prune)
```

## Parts

| Directory | Stack | Role |
|---|---|---|
| `seed/` | Node.js 20+ (zero deps) | Idempotent Admin API seed script (`seed/seed.mjs`, `seed/admin.mjs`). |
| `cli/` | Go (`lumo-auth-go`) | `forge` CLI: `login`, `deploy <env>`, `cleanup`, `logout`, `doctor`. |
| `gateway/` | Go (`net/http`, `lumo-auth-go`) | Local JWT verification, cached RFC 7662 opaque introspection, RFC 8693 exchange to `build-service`. |
| `build-service/` | Go (`net/http`, `lumo-auth-go`) | Verifies `build-service` audience, exchanges token for `artifact-service`, handles `/v1/prune`. |
| `artifact-service/` | Python (`FastAPI`, `lumoauth[fastapi,verify]`) | Verifies `artifact-service` audience, signs container digest, exchanges token for `deploy-service`. |
| `deploy-service/` | Node.js (`Express`, `@lumoauth/backend`, `@lumoauth/agent`, `@lumoauth/api-client`) | Verifies `deploy-service` audience, enforces `deploy.staging`/`deploy.production` RBAC, returns the 3-hop audit trail, plus `src/ci-sync.mjs`. |
| `.github/workflows/` | GitHub Actions + `lumo` CLI | Spawns a temporary sandbox on pull requests, applies configuration, checks idempotency, and destroys the sandbox. |
| `e2e/` | Node.js 20+ | Automated verification (`npm run test:check` offline, `npm run test:e2e` live). |

## Setup

1. Copy the environment template and fill in `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY`:

   ```bash
   cp .env.example .env
   ```

   Create your organization API key in the portal at `https://app.lumoauth.dev/orgs/<org>/portal/api-keys` with scopes:
   `admin:clients:read`, `admin:clients:write`, `admin:permissions:read`, `admin:permissions:write`, `admin:roles:read`, `admin:roles:write`, `admin:users:read`, `admin:users:write`, `admin:settings:read`, `admin:settings:write`, and `authz:check`.

2. Seed the organization (safe to re-run — creates no duplicates):

   ```bash
   npm run seed
   ```

   Copy the printed client IDs and one-time client secrets into `.env`.

3. Start the four backend services:

   ```bash
   npm run dev
   ```

   Or check your local CLI configuration first:

   ```bash
   cd cli && go run . doctor
   ```

## Walkthrough

1. Sign in as a developer using the device authorization grant:

   ```bash
   cd cli && go run . login
   ```

   Open the verification URL printed in the terminal, enter the user code, and approve sign-in.

2. Deploy to staging and inspect the 3-hop decoded audit trail in the output:

   ```bash
   go run . deploy staging --service checkout-api --ref main
   ```

3. Deploy to production without holding the `deploy-production` role and read the `403 Forbidden` refusal naming `deploy.production`:

   ```bash
   go run . deploy production --service checkout-api --ref main
   ```

4. Run the nightly M2M cleanup job (`builds:prune` succeeds; requesting `deployments:write` is refused):

   ```bash
   go run . cleanup
   ```

5. Run the CI configuration drift check against your organization using `@lumoauth/api-client`:

   ```bash
   npm --prefix deploy-service install
   npm run ci:check
   ```

6. Verify local checks (no live org required) or run the live suite:

   ```bash
   npm run test:check
   npm run test:e2e
   ```

## Notes on LumoAuth token-exchange audience rules

- RFC 8707 resource indicators must be absolute `https://` URIs (or `http://localhost`) without fragments. Forgeline therefore decouples the logical `*_RESOURCE` audience URIs (`https://build.forgeline.example.com`, `https://artifacts.forgeline.example.com`, `https://deploy.forgeline.example.com`) from the internal HTTP transport URLs (`http://build-service:4101`, etc.).
- LumoAuth binds client-initiated RFC 8693 token exchange and RFC 7662 opaque introspection to the calling confidential client's own `client_id`. If you switch `Forgeline Gateway` to opaque access tokens to exercise the introspection path, sign in with `GATEWAY_CLIENT_ID` so the gateway is authorized to introspect and exchange that token.

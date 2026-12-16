# Forgeline

An internal developer platform. A developer signs in to the `forge` command with a code in the browser, and runs `forge deploy staging`. The gateway gives each of three services (Go, Python, Node.js) its own token, which names the developer, one service and one scope. The last service checks whether the developer may deploy to that environment. A nightly job runs with its own credentials and one scope.

## How a deploy works

```
forge (Go) ── developer's token ──► gateway (Go, :4100)
                                      │  verifies the token, asks LumoAuth whether it was revoked
                                      ├─ token for build-service,    scope builds:run         ──► build-service (Go)
                                      ├─ token for artifact-service, scope artifacts:publish  ──► artifact-service (FastAPI)
                                      └─ token for deploy-service,   scope deployments:write  ──► deploy-service (Express)
                                                                                                    └─ deploy.staging / deploy.production?
```

The gateway holds the only client secret for this path. It also runs the device authorization grant for the CLI, so the developer's token is issued to the gateway. LumoAuth exchanges a token only for the application that it was issued to, so the gateway makes all three exchanges. A service cannot turn the token that it received into a token for another service.

## Parts

| Folder | Built with | Job |
|---|---|---|
| `cli/` | Go | `forge login`, `deploy`, `cleanup`, `logout` and `doctor` |
| `gateway/` | Go | Sign-in for the CLI, token checks, token exchange |
| `build-service/` | Go | Runs builds, and prunes old ones for the nightly job |
| `artifact-service/` | Python, FastAPI | Publishes the image |
| `deploy-service/` | Node.js, Express | Checks the permission and deploys. Also has `src/ci-sync.mjs` |
| `seed/` | Node.js, no packages | Creates scopes, applications, permissions, roles and the developer |
| `.github/workflows/` | GitHub Actions, `lumo` CLI | Tests the configuration in a sandbox organization |

## Before you start

- Docker with Docker Compose, Node.js 20 or later, and Go 1.22 or later
- A LumoAuth organization for testing
- Two API keys from `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`:
  - `LUMOAUTH_API_KEY` for the seed script and the CI check, with `admin:clients:*`, `admin:permissions:*`, `admin:roles:*`, `admin:users:*` and `admin:settings:read`
  - `DEPLOY_SERVICE_API_KEY` with `authz:check` only. The administrator who creates it needs the `policies.view` permission.

## Set up and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/forgeline
cp .env.example .env
```

1. Set `LUMOAUTH_ORG_ID`, `LUMOAUTH_API_KEY` and `DEPLOY_SERVICE_API_KEY` in `.env`.
2. Run the seed script, and copy the values that it prints into `.env`:

   ```bash
   npm run seed
   ```

3. Start the gateway and the services, and leave the terminal open:

   ```bash
   npm run dev
   ```

4. In a second terminal, check the settings of the CLI:

   ```bash
   cd examples/apps/forgeline/cli
   go run . doctor
   ```

## Walkthrough

```bash
go run . login               # open the link, sign in as DEVELOPER_EMAIL, click Authorize
go run . deploy staging      # works: the output shows aud, scope and sub for each service
go run . deploy production   # refused: the developer does not hold deploy.production
go run . cleanup             # the nightly job: builds:prune works, deployments:write is refused
go run . logout              # ends every token of this sign-in
```

To allow the production deploy, give the developer the role **Deploy Production** in the portal and run the command again.

## Check the configuration in CI

```bash
npm --prefix deploy-service install
npm run ci:check
```

The script compares the scopes, permissions and roles of your organization with the list in `deploy-service/src/ci-sync.mjs`. It exits with code 2 when something differs, and `npm run ci:sync` applies the difference. The workflow in `.github/workflows/sandbox-config.yml` runs the same check in a temporary sandbox organization for each pull request. It works when this folder is the root of a repository.

## Verify

```bash
# Offline
npm run test:check

# The walkthrough with the real CLI and a browser, while `npm run dev` runs
npm install
npx playwright install chromium
npm run test:e2e
```

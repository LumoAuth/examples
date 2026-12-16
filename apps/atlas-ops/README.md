# Atlas Ops

A fleet of agents that handles an incident at night. No agent stores a secret, and a person decides about production.

## Scenario

At three in the morning, release `v2.14.3` breaks the checkout service of Northwind Labs. The **triage agent** reads the alert and finds the release that caused it. The **deploy agent** rolls back staging by itself. For production it asks the engineer on call, who allows or refuses exactly that rollback. When an agent misbehaves, one switch in the Fleet Console stops the fleet, and the remediation service refuses the tokens that it accepted a moment ago.

## Parts

| Folder | Built with | Job |
|---|---|---|
| `seed/` | Node.js | Creates the agents, people, role and client. Writes service account tokens and manifests. |
| `triage-agent/` | TypeScript, `@lumoauth/agent` | Reads the alert, reports its model usage, and hands the incident to the deploy agent. |
| `deploy-agent/` | Python, Google ADK, `lumoauth` | Rolls back staging, and asks the engineer on call before production. |
| `remediation-service/` | Go, `github.com/lumoauth/lumo-auth-go` | Checks every rollback, and receives security events from LumoAuth. |
| `web/` | React, `@lumoauth/react` | The Fleet Console: alert, rollbacks, agents, kill switch and security events. |
| `k8s/` | Kubernetes | The manifests of the two services and of the triage Job. |

## What you need

- Node.js 20 or later, Docker, and `kubectl`.
- A Kubernetes cluster with a public issuer, because LumoAuth reads the public keys of the cluster from there. The managed clusters of AWS, Google Cloud and Azure have one. This command prints it: `kubectl get --raw /.well-known/openid-configuration`.
- A public HTTPS address for port 8080 of your machine, such as a tunnel. LumoAuth sends the security events there.

## Set up

1. Copy the settings, then create an API key at `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`. The comment in `.env` lists its scopes.

   ```bash
   cp .env.example .env
   npm install
   ```

   Set `LUMOAUTH_ORG_ID`, `LUMOAUTH_API_KEY`, `K8S_ISSUER`, `REMEDIATION_PUBLIC_URL` and `SSF_BEARER_TOKEN` in `.env`.

2. Create the agents, the people and the client. A second run creates no duplicates.

   ```bash
   npm run seed
   ```

   Copy the three values at the end to `.env`. Keep the password of Marcus Okafor, the engineer on call. The seed prints it once.

3. Write a service account token for each agent to `.workload/`, then start the application.

   ```bash
   npm run tokens
   npm run dev
   ```

4. Do the two steps in the portal that the seed printed: the relationships, and the stream for security events. Then select **Send verification** in the menu of the stream. The event appears in the Fleet Console.

| Address | What runs there |
|---|---|
| `http://localhost:5173` | Fleet Console |
| `http://localhost:8080` | Remediation service |
| `http://localhost:8081` | Deploy agent |

## Walkthrough

1. Open the Fleet Console, sign in as Marcus Okafor, and select **Trigger 03:00 alert**. Both deployments turn to **Degraded**.
2. Run `npm run triage`. The triage agent proves where it runs, reads the alert, and hands the incident to the deploy agent. `checkout-staging` is healthy a few seconds later.
3. Open `https://app.lumoauth.dev/account/my-agents` in the same browser and select **Allow**. The same request is in an email and in the LumoAuth app. `checkout-prod` is healthy again, and the console names who approved it.
4. Trigger the alert again, run `npm run triage`, and select **Refuse**. Production stays as it is.
5. Suspend **Atlas Deploy Agent** in the console. LumoAuth sends a `session-revoked` event. Trigger the alert and run `npm run triage` again: the remediation service answers `401 token_revoked`.
6. Select **Suspend entire fleet** and run `npm run triage`. The triage agent gets no token. Resume both agents at the end.
7. Set `TRIAGE_MODEL_TOKENS=30000` in `.env`, trigger the alert, and run `npm run triage` twice. The first run uses up the daily budget, and LumoAuth refuses the second one.

`npm run triage` writes new service account tokens first, because LumoAuth accepts each platform token once.

The walkthrough also runs as a test. Steps 1 to 6 take about a minute:

```bash
npx playwright install chromium
ONCALL_ENGINEER_PASSWORD='the password from the seed' npm run test:e2e
```

## Run it in the cluster

```bash
docker compose --profile triage build
docker compose --profile triage push remediation-service deploy-agent triage-agent
npm run --silent manifests | kubectl apply -f -
kubectl --namespace atlas-ops port-forward service/remediation-service 8080
```

Set `IMAGE_PREFIX` in `.env` to your registry first. Each pod gets its own token from Kubernetes, so `npm run tokens` is not needed. Start the triage agent as a Job:

```bash
npm run --silent manifests -- triage-job | kubectl create -f -
```

## Run the triage agent in GitHub Actions

Set `TRIAGE_WORKLOAD_PROVIDER=github` and `GITHUB_REPO`, then run the seed again. Copy `.github/workflows/triage.yml` to your repository, with the folder `triage-agent`. The workflow needs public HTTPS addresses of the remediation service and the deploy agent. Set `DEPLOY_AGENT_PUBLIC_URL` too, because the DPoP proof covers the address that the caller used.

## Use a model

Set `GOOGLE_API_KEY`, and a Gemini model chooses the tools of the deploy agent. Any server with the OpenAI Responses API works too, a local one included: leave `GOOGLE_API_KEY` empty and set `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL`.

The approval is inside the production tool, and the remediation service checks it in any case. A model that insists receives `approval_required`.

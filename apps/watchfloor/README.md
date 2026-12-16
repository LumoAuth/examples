# Watchfloor

A console for the security team of one LumoAuth organization. It shows incidents, webhooks, the stream of audit events and shared signals in one place. An analyst can suspend an agent, and can tell LumoAuth that a session is stolen. LumoAuth then ends the sessions of that person, and Watchfloor ends them too.

## Parts

- **`receiver/`** (Express 5, `@lumoauth/express`, `jose`): receives everything that LumoAuth sends, and serves the console.
  - `src/server.mjs` has the routes. A webhook needs a valid signature, a signal needs a bearer token and a valid signature, and an audit event needs a bearer token. The console needs a sign-in and the permission `watchfloor.operate`.
  - `src/verify.mjs` has the checks, and `src/ssf.mjs` signs the events that Watchfloor sends to LumoAuth.
- **`collector/`** (OpenTelemetry Collector): stands in for a SIEM. It writes each audit event to `collector/data/siem-events.jsonl`.
- **`scripts/`** (Node.js, no dependencies): the attack drill, and a sender for a signed `session-revoked` event.
- **`seed/`** (Node.js, no dependencies): creates the role, the accounts, the agent, the application, the policy and the webhook.
- **`e2e/`**: `walkthrough.mjs --check` runs offline. Without `--check`, it plays the walkthrough in a browser.

## Before you start

- Node.js 20 or later, and Docker for the collector
- A LumoAuth organization for testing that serves no real users. The drill sends wrong passwords to it.
- A public HTTPS address for port `3000`, for example from a tunnel such as ngrok or Cloudflare Tunnel. LumoAuth sends webhooks, signals and audit events to public `https://` addresses only.
- Two API keys from `https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`:
  - `LUMOAUTH_API_KEY` for the seed script: read and write for `admin:users`, `admin:agents`, `admin:clients`, `admin:permissions`, `admin:roles`, `admin:webhooks` and `admin:abac`
  - `RECEIVER_API_KEY` for the receiver: `authz:check`, `admin:agents:read`, `admin:agents:write` and `admin:audit:read`

## Set up and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/watchfloor
cp .env.example .env
npm install --prefix receiver
```

1. Start the tunnel to port `3000`. In `.env`, set `LUMOAUTH_ORG_ID`, the two API keys, and `RECEIVER_PUBLIC_URL` with the address of the tunnel. Set `LUMOAUTH_URL` too if your organization is in the EU region.
2. Run the seed script, and copy the values that it prints into `.env`:

   ```bash
   npm run seed
   ```

3. Start the collector and the receiver:

   ```bash
   docker compose up -d collector
   npm run dev
   ```

   Or start both with Docker Compose: `docker compose up --build`. If your user ID is not 1000, set `HOST_UID` in `.env` first.
4. Fill in five pages of the portal. The receiver must run, because LumoAuth calls it. `npm run seed` prints the links.

   | Page | Values |
   |---|---|
   | **Settings > Integrations > SIEM & log export** | **Generic HTTP (OCSF)**. Endpoint URL `<RECEIVER_PUBLIC_URL>/siem/ocsf`, Authorization header `Bearer <SIEM_BEARER_TOKEN>`. Turn on **Enable this sink**, then click **Send test event**. |
   | **Settings > Integrations > Alert channels** | **Email**, Slack or another channel, with the minimum severity **High**. |
   | **Security > Threat detection > Rules** | Under password spraying, set **Accounts tried by one source** to `5` and tick **Block the sources**. |
   | **AI Agents > Agent activity > Security signals > Streams (outbound)** | **Create stream**. Delivery endpoint `<RECEIVER_PUBLIC_URL>/ssf/receive`, audience `<SSF_AUDIENCE>`, bearer token `<SSF_BEARER_TOKEN>`. |
   | **AI Agents > Agent activity > Security signals > Receivers (inbound)** | **Add receiver**, preset **Generic**. Issuer `<RECEIVER_PUBLIC_URL>`, JWKS URL `<RECEIVER_PUBLIC_URL>/ssf/jwks.json`. |

5. LumoAuth shows the stream ID and the bearer of the receiver once. Copy them into `.env` as `SSF_INBOUND_STREAM_ID` and `SSF_INBOUND_BEARER`, and start the receiver again.

## Walkthrough

1. Open `http://localhost:3000` and sign in as `maya.chen@northwind-labs.example.com` with `ANALYST_PASSWORD`. An account without the role **SOC Analyst** reads "Your account cannot use Watchfloor".
2. Click **Suspend agent**. LumoAuth revokes the tokens of the agent. Within seconds, the console shows the webhook `agent.updated` and a verified `session-revoked` signal. Click **Reactivate agent**.
3. Read the **Audit stream**. The same events are in `collector/data/siem-events.jsonl` and in `docker compose logs collector`.
4. Click **Send signal** with Maya's own address. LumoAuth ends her sessions and sends a signal back. Watchfloor then shows "Your session has ended". Sign in again. `npm run signal` does the same from a terminal.
5. Run the attack drill. Repeat the slug of your organization to confirm it:

   ```bash
   npm run attack -- --org <slug>
   ```

   The console shows `threat.incident.opened` within two minutes, and the alert reaches your channel. Open the incident in the portal.

LumoAuth never blocks an address that an administrator signed in from during the last 30 days. If you run the drill on the machine that you use for the portal, the incident says "Not blocked" for your address. To see a block, run the drill from another network. The address is then in the **Block list** of the portal. Wait 30 minutes between two drills. LumoAuth takes five attempts from one address in 15 minutes on the JSON sign-in. After ten failed sign-ins in 30 minutes, it refuses every sign-in from that address, with `429`.

The signals are signed with the key in `.keys/`. LumoAuth keeps the public key for up to 15 minutes, so it refuses signals with a new key during that time.

### Optional settings

- **`lumo tunnel` for the webhooks.** Set `ALLOW_UNSIGNED_TUNNEL=1` and run `lumo tunnel --to http://localhost:3000/webhooks/lumoauth`. The tunnel sends unsigned events, so the receiver takes them only from a program on the same machine. The signals and the audit events still need the public address.
- **OTLP straight to the collector.** Give port `4318` its own HTTPS address, and add a second sink **OpenTelemetry (OTLP/HTTP)** with the same Authorization header.
- **Device check.** With `REQUIRE_COMPLIANT_DEVICE=1`, the kill switch asks LumoAuth whether the device of the analyst is managed and compliant. Without a device posture integration, LumoAuth cannot confirm that, and the kill switch answers `403`.

## Verify

```bash
# Offline: files, settings, and the checks of the receiver
npm run test:check

# The walkthrough in a browser, with the receiver running in another terminal
npm install
npx playwright install chromium
npm run test:e2e

# The same with the attack drill at the end
npm run test:e2e -- --attack
```

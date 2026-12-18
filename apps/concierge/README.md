# Concierge

Concierge is a travel assistant. It reads your calendar, finds flights, and books one after you allow it. It works with your own calendar and your own travel account, and it never gets their passwords or long-lived tokens.

You do not need a model. Without one, Concierge looks for a few words in your message and follows a fixed plan, and every LumoAuth step is the same. Set `OPENAI_API_KEY` if you want a model to choose the tools. Any server with the OpenAI Responses API works, also a local one: set `OPENAI_BASE_URL` and `OPENAI_MODEL`. A small model sometimes answers without using a tool. Then send the message again.

## Parts

| Folder | What it is |
|---|---|
| `web/` | The app (Next.js, `@lumoauth/nextjs`): sign-in, chat, bookings, and the panel "How this works". |
| `agent/` | Concierge (OpenAI Agents SDK, `@lumoauth/agent`). It acts for the signed-in person and asks for an approval before each purchase. |
| `mcp-travel/` | MCP server with the calendar and travel tools (`@lumoauth/mcp`). |
| `mock-services/` | Two sample services with their own OAuth 2.0 servers: Northwind Calendar (port 4103) and Globex Travel (port 4104). |
| `seed/` | Creates what the application needs in your organization. |

## What you need

- A LumoAuth organization for tests, and an API key of it. `.env.example` lists the scopes of the key.
- Node.js 20.9 or later. Or Docker, for the parts themselves.
- A tunnel that gives the ports 4103 and 4104 a public `https://` address. LumoAuth stores tokens only for services with such an address. `lumo tunnel` does not do this, because it forwards webhooks only.

Connections, just-in-time approvals and agents that act for people are not in every plan. See the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Set up and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/concierge
cp .env.example .env
```

1. Fill in `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` in `.env`.
2. Create the resources, and paste the printed values into `.env`:

   ```bash
   npm run seed
   ```

   The seed also creates Jordan Patel (`jordan.patel@northwind-labs.example`). It prints the password once, as `DEMO_USER_PASSWORD`.
3. Open a tunnel to port 4103 and one to port 4104.
4. Make the two connections in the portal. Only a person can do this. Open `<portal>/connections/create` once for each service and enter the values that the seed printed, with the addresses of your tunnels:

   - **Provider template**: **Custom OAuth 2.0 provider**
   - **Whose account is used**: **User-delegated**
   - **Endpoints**: open this section and enter the three addresses. Leave **Use PKCE** on.
   - **Permitted agents**: **Concierge**

   Paste the two IDs (`conn_…`) into `CALENDAR_CONNECTION_ID` and `TRAVEL_CONNECTION_ID`.
5. Install the parts and start them:

   ```bash
   npm run setup
   npm run dev
   ```

   With Docker, run `docker compose up --build` instead.

Open `http://localhost:3000`. If a setting is missing, the page names it.

You can run the seed again at any time. It changes only what is missing. If you lost a secret, `npm run seed -- --rotate` makes new ones.

## Walkthrough

1. Sign in as Jordan. LumoAuth asks once whether Concierge App may use the account. Select **Authorize**.
2. Ask "What is in my calendar on Friday?" Concierge has no access yet and points to the page **Accounts agents can use**.
3. Open that page. For each of the two services, tick **Concierge**, select **Link account**, and then **Allow access** at the service.
4. Ask "Book flight TP-204 to Lisbon on Friday and put it in my calendar." Concierge finds the flight for 640 USD and waits.
5. Select **Answer in LumoAuth**. The page **AI agents acting for you** shows the flight, the day and the price. Select **Allow**. After a few seconds the flight is booked and in the calendar.
6. In the panel **How this works**, open the claims of a token. `sub` is Jordan and `act.sub` is Concierge.
7. Ask "Book flight AC-441 to Zurich on Friday." On the LumoAuth page, select **Refuse**. Concierge does not book it.
8. On the same page, select **Revoke** for Concierge. LumoAuth also unlinks the two accounts, because no other agent uses them. Ask for the calendar again: Concierge has no access.

A request expires after five minutes without an answer. LumoAuth also sends an email about each request. Open bookings are kept in memory, so a restart of the agent forgets them.

The sample services also keep their tokens in memory. A restart of them ends the links: unlink both accounts and link them again.

## Check it

```bash
npm run check       # offline: files, settings and the sample services
npm install && npx playwright install chromium
npm run test:e2e    # the walkthrough above in a browser, against your organization
```

`npm run test:e2e` uses Chromium. Set `E2E_BROWSER=firefox` or `E2E_BROWSER=webkit` to use another browser.

## How a purchase is protected

- **The travel tools decide, not the model.** `book_flight` refuses every call without an approval for this flight, this day and this price. It reads the price from Globex Travel. So it does not matter what a model says or how often it tries.
- **A person must allow it.** LumoAuth takes the answer from the person for whom Concierge asks, or from a reviewer of the organization. Concierge cannot answer.
- **An approval pays for one ticket.** It is valid for two minutes, and the travel tools accept it once. With more than one copy of the server, keep the used approvals in a shared store.
- **Concierge never sees a token of a linked account.** Only the travel tools get one from the Token Vault, for each call again.
- **Every token names both.** `sub` is the person and `act.sub` is Concierge. The travel tools refuse Concierge alone and the person alone.
- **The access token of the person stays on the server.** The app keeps it in an encrypted cookie and sends it only to the agent, whose port must stay private.

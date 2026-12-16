# Havendesk

Havendesk is a support desk. The agent **Haven** works tickets next to a support representative: it reads the ticket and the invoices, drafts a reply, and issues refunds. Refunds under $100 go through an auto-approve rule. From $100 on, a support lead must approve. The lead can also suspend Haven at any time.

You do not need a model. Haven writes its replies from fixed texts, and every LumoAuth step is the same. Set `OPENAI_API_KEY` if you want a model to write the replies. Any server with the OpenAI Responses API works, also a local one: set `OPENAI_BASE_URL` and `OPENAI_MODEL`.

## Parts

| Folder | What it is |
|---|---|
| `web/` | The dashboard (Next.js, `@lumoauth/nextjs`): sign-in, ticket queue, approvals, kill switch, audit timeline, webhook route. |
| `agent/` | Haven (LangGraph, `lumoauth`). It acts for the representative on tickets and asks LumoAuth for an approval before each refund. |
| `mcp-ticketing/` | MCP server for tickets (FastMCP, `lumoauth-fastmcp`). |
| `mcp-billing/` | MCP server for invoices and refunds. It accepts only calls that Haven signed. |
| `seed/` | Creates everything that the application needs in your organization. |

## What you need

- A LumoAuth organization for tests, and an API key of it. `.env.example` lists the scopes of the key.
- Node.js 20.9 or later and Python 3.11 or later. Or Docker, for the parts themselves.

Just-in-time approvals and agents that act for people are not in every plan. See the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Set up and run

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/havendesk
cp .env.example .env
```

1. Fill in `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` in `.env`.
2. Create the resources, and paste the printed values into `.env`:

   ```bash
   npm run seed
   ```

   The seed also creates two people, Sam Rivera (`sam.rivera@havendesk.example`, representative) and Lena Ortiz (`lena.ortiz@havendesk.example`, lead). It prints their password once, as `DEMO_USER_PASSWORD`.
3. Create the auto-approve rule in the portal. Only a person can do this. Open `<portal>/agents/rules/auto-approve`, select **Create rule**, choose **Haven**, and enter the type `billing_refund` and the action `write`. A rule works for 7 days at most.
4. Install the parts and start them:

   ```bash
   npm run setup
   npm run dev
   ```

   With Docker, run `docker compose up --build` instead.

Open `http://localhost:3000`. If a setting is missing, the page names it.

You can run the seed again at any time. It changes only what is missing. If you lost a secret, `npm run seed -- --rotate` makes new ones.

## Walkthrough

1. Sign in as Sam. LumoAuth asks once whether Havendesk may use the account. Select **Authorize**.
2. Open ticket `HD-1042` and select **Ask Haven to triage & draft**. Haven reads the ticket and the invoices, and writes a draft.
3. In the panel **How this works**, open the claims of a token exchange. `sub` is Sam and `act.sub` is Haven.
4. Check the draft and select **Accept & post reply**. The posted reply names Sam and Haven.
5. Open `HD-1043` and select **Refund $20**. The auto-approve rule allows it, and Haven refunds at once.
6. Open `HD-1042` and select **Refund $400**. Haven waits for a lead.
7. Sign in as Lena in a private window. Open **Approvals** and select **Approve refund**. Sam's page shows the finished refund after a few seconds.
8. As Sam, ask for the $450 refund on `HD-1044`. As Lena, select **Deny refund**. Haven tells Sam that it stopped.
9. As Lena, open **Lead & Audit** and suspend Haven. Haven can do nothing until you select **Resume Haven**.

A request expires after five minutes without a decision. The tickets and invoices are kept in memory, so a restart brings them back.

## Check it

```bash
npm run check       # offline: files and settings
npm install && npx playwright install chromium
npm run test:e2e    # the walkthrough above in a browser, against your organization
```

## How the refund is protected

- **Haven refunds under its own name.** LumoAuth takes approval requests only with the agent's own token, and an approval works only for the caller that asked for it. The dashboard checks that the representative may ask (`tickets.refund`). The request and the refund record name that person.
- **Nobody approves their own refund.** Representatives have no `jit.approve` permission. The dashboard also refuses a lead who asked for the refund. A lead who decides in the LumoAuth portal instead does not pass this second check.
- **An approval is for one invoice and one amount.** Both are in its identifier, and the billing server accepts an approval once.
- **$100 counts for the invoice, not for the call.** Several small refunds on one invoice need a lead when they reach $100 together.
- **A stolen token is not enough.** The billing server checks an Ed25519 signature (RFC 9421) over each call from Haven.

## Webhooks

The tab **Lead & Audit** shows the approval and agent events that LumoAuth sends. LumoAuth delivers to a public `https://` address only. Open a tunnel to port 3000, set `WEBHOOK_URL` to `https://<your-tunnel>/api/webhooks/lumoauth`, run the seed again, paste the printed `LUMOAUTH_WEBHOOK_SECRET`, and restart.

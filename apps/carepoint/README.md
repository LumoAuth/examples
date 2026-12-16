# Carepoint

Carepoint is a portal for clinical records at the fictional **Northwind General Hospital**. LumoAuth decides about every read and write with attributes: the care team of the clinician, the shift, and the network. In an emergency, a clinician can override a refusal for one hour after a fresh second factor. The privacy officer gets a signed alert at once.

## Parts

- **`web/`**: the clinical portal (Next.js, `@lumoauth/nextjs`). It keeps the tokens in encrypted httpOnly cookies, so the browser never gets one.
- **`api/`**: the Records API (FastAPI, `lumoauth[verify,fastapi]`). It verifies the access token and asks LumoAuth before it returns or changes a record.
- **`otel-collector.yaml`**: an OpenTelemetry Collector that stands for the SIEM of the hospital.
- **`saml-idp/`**: an optional sample SAML identity provider of the hospital.

## Before you start

- Node.js 22 or later, and Python 3.11 or later.
- A LumoAuth sandbox organization. Create it at `https://eu.app.lumoauth.dev` when identity data must stay in Europe.
- An API key from `https://eu.app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`. `.env.example` lists the scopes that it needs.

Check that your plan includes attribute-based access control, log export, and SAML in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Run it

```bash
git clone https://github.com/LumoAuth/examples
cd examples/apps/carepoint
cp .env.example .env
```

1. Write `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` into `.env`. Change `LUMOAUTH_URL` when your organization is not in the EU region.
2. Install the packages. This command creates a Python environment in `api/.venv`.

   ```bash
   npm run setup
   ```

3. Run the seed script, and paste the printed values into `.env`. The passwords appear only once.

   ```bash
   npm run seed
   ```

   A second run creates no duplicates. `npm run seed -- --new-passwords` sets new passwords, and `npm run seed -- --new-secret` rotates the client secret.

4. Start the API on port 8000 and the portal on port 3000.

   ```bash
   npm run dev
   ```

   With Docker, `docker compose up --build` starts the same two parts and the collector.

## Walkthrough

Use a separate browser profile for each person, because each one has a LumoAuth session.

1. Open `http://localhost:3000` and sign in as an administrator of the organization, for example as the person who created it. LumoAuth denies all three records, because you have no care team.
2. Open **Staff roster**. Select **Sign in for roster changes**, and then **Store attributes in LumoAuth**.
3. Sign in as `elena.rossi@northwind-health.example.com`. Elena reads `pat-1001`, the record of Sofia Lindqvist, and saves a progress note. The records `pat-1002` (legal hold) and `pat-2001` (another ward) stay closed, and their names stay hidden.
4. Select **View from outside the hospital**. LumoAuth now denies `pat-1001` too.
5. As the administrator, select **End shift** for Elena on the roster. Reload `pat-1001` as Elena. The refusal names `user.on_shift`.
6. Select **Break glass**, write a reason, and select **Start the override**. The Records API asks for a second factor. LumoAuth helps Elena to add one, for example an authenticator app. Start the override again, and Elena reads the record for one hour. She cannot write, and `pat-1002` stays closed.
7. Sign in as `priya.nair@northwind-health.example.com` and open **Privacy console**. It shows the override, the alert, and the audit log. Write a draft of a policy, compare its conditions, and apply it.
8. Select **Export data** for `pat-1001`, and then **Erase**. Try **Erase** for `pat-1002`: the legal hold prevents it.
9. Sign in as `marcus.cole@northwind-health.example.com`. Marcus is off shift and may not override a refusal. He reads `pat-2001` after the administrator starts his shift.

Sofia Lindqvist (`sofia.lindqvist@example.com`) reads no record in this portal. She asks for a copy or for the deletion of her account at `https://eu.app.lumoauth.dev/account/privacy`. The request then appears in the LumoAuth portal under **Subject requests**.

## Optional connections

### Events of LumoAuth as webhooks

LumoAuth calls only public HTTPS addresses. Set `BREAK_GLASS_WEBHOOK_URL` to an address that reaches `/api/webhooks/break-glass`, run `npm run seed`, and paste the new `BREAK_GLASS_WEBHOOK_SECRET`. Then restart Carepoint. The privacy console lists sign-ins and second factors next to the overrides.

### SIEM

`docker compose up collector` starts the collector, and the Records API sends it a record for every override. To add the audit log of LumoAuth, give the collector a public HTTPS address. Create an OpenTelemetry sink under **Integrations > SIEM & log export**, and turn on **Enable this sink**.

### SAML sign-in

1. Start the sample identity provider with `docker compose up -d saml-idp`, and open `http://localhost:8080/simplesaml/saml2/idp/metadata.php`.
2. In the LumoAuth portal, open `https://eu.app.lumoauth.dev/orgs/<org>/portal/saml-idps/new`. Select **Paste the metadata XML instead**, paste the XML, and select **Fetch from metadata URL**.
3. Enter the display name `Northwind General Hospital`, and turn on **Show a button on the login page**. Turn off **Just-in-time provisioning**, because the seed script created the accounts. Then add the identity provider.
4. Open Elena under **Users**, select **Edit** and **Federated identities**, and link the NameID `elena.rossi@northwind-health.example.com`. Without this link, LumoAuth refuses the SAML sign-in of an account that exists.
5. Sign in to Carepoint with **Sign in with Northwind General Hospital**, the username `elena`, and the password `password`.

## Tests

```bash
npm run test:e2e:check   # files and settings, without an organization
npx playwright install chromium
npm run test:e2e         # the walkthrough in a browser, while `npm run dev` runs
```

The second test needs `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`. It erases the record of Sofia, so restart Carepoint before another run.

## Limits

- The records, the overrides, and the policy drafts live in memory. A restart brings the sample records back.
- The network zone comes from the address that the browser has at the portal. Behind a proxy, the proxy must overwrite `X-Forwarded-For`; otherwise a person can send a false address.
- The policy draft comes from a small keyword reader. It ignores words that it does not know.
- **Erase** changes only the clinical record. The LumoAuth account needs its own request.

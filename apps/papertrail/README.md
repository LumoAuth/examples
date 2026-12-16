# Papertrail — ReBAC Document Collaboration (Northwind Labs)

Papertrail is a document workspace whose entire permission model runs on **LumoAuth Zanzibar relationships** (ReBAC) and **OpenID AuthZEN 1.0**, paired with passkeys, email-first magic-link guest invites, and hosted account self-service pages.

- **Authors** (Maya Chen) create folders and documents and share them with people or groups.
- **Teammates** (Liam Patel) inherit read access across every document inside a shared folder through `group:design-team#member`, and inherit review commenting through their LumoAuth group role.
- **External guests** (Samira Reyes) sign in with a single-use link from an email and can open only the document that is shared with them.
- The **relationship panel** sits beside every document for members of the team. It calls Zanzibar `expand`, draws the inheritance path, and repeats the check for a chosen person. Guests do not see it.

## Architecture

```mermaid
flowchart LR
  browser["Papertrail Web (React + Vite)"]
  api["Documents API (FastAPI)"]
  lumo["LumoAuth Organization"]
  store["SQLite Document Store"]

  browser -->|"1. Sign in (PKCE, passkeys, magic link)"| lumo
  browser -->|"2. Bearer JWT requests"| api
  api -.->|"3. Verify JWT locally via JWKS"| lumo
  api -->|"4. Zanzibar check & expand + AuthZEN"| lumo
  api -->|"5. Guest magic-link invite"| lumo
  api -->|"6. Read / save document content"| store
```

## Parts

| Directory | Stack | Responsibility |
|---|---|---|
| `seed/` | Node.js 20+ (no dependencies) | Admin API script that creates the application, the users, the group and the roles, and writes `seed/zanzibar-blueprint.json`. |
| `api/` | FastAPI, `lumoauth[fastapi,verify]` | Verifies JWT access tokens locally via JWKS, enforces Zanzibar `check` and AuthZEN `evaluation` on every read/edit, expands userset trees to explain paths, and sends guest magic links. |
| `web/` | React, Vite, TypeScript, `@lumoauth/react` | Folder tree, document editor, share dialog, visual relationship path explainer, passkey/magic-link sign-in, first-run `ConfigCheck`, and interactive `HowThisWorks` panel. |
| `e2e/` | Node.js 20+, Playwright | `--check` tests the files without an organization. The live mode asks LumoAuth about every relationship and runs the walkthrough in a browser. |

## Setup

### 1. Create your `.env` file

```bash
cp .env.example .env
```

Set `LUMOAUTH_ORG_ID`, `LUMOAUTH_API_KEY` and `GUEST_EMAIL` in `.env`. The guest signs in with a link from an email, so use an address that you can read. Create the API key in your organization portal at:

`https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`

Grant the scopes listed in `.env.example` (runtime needs `authz:check`; seeding also needs `admin:*:read/write`). Make sure the administrator who creates the key holds `policies.view` so the API can call `expand` and check access for other users.

### 2. Run the idempotent seed script

```bash
npm run seed
```

`npm run seed` creates these resources, and a second run creates no duplicates:

- The public PKCE application **Papertrail Web** with JWT access tokens
- Passkey sign-in (`passkey_enabled: true`) and magic-link sign-in (`magic_link_enabled: true`)
- The permissions `papertrail.documents.comment` and `papertrail.folders.create`, the roles `design-reviewer` and `papertrail-author`, and the group `design-team`
- Three verified fictional users: Maya Chen (author), Liam Patel (member of `design-team`), and Samira Reyes (guest without a password)
- `seed/zanzibar-blueprint.json` with the `group`, `folder`, and `document` schemas and the eleven initial tuples

Paste the printed block into `.env`. It holds the passwords of Maya and Liam, which the script prints only once. For new passwords, run `npm run seed -- --new-passwords`.

### 3. Add the Zanzibar namespaces and tuples in the portal

LumoAuth has no REST endpoint that writes Zanzibar namespaces or tuples, so you add them in the portal. Check that your plan includes fine-grained authorization in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

1. Create the namespaces `group`, `folder`, and `document` at `https://app.lumoauth.dev/orgs/<org>/portal/zanzibar/namespaces/create`. Enter the name, open **Schema JSON**, and paste the printed line.
2. Add the eleven printed tuples at `https://app.lumoauth.dev/orgs/<org>/portal/zanzibar/tuples/create`.
3. Run `npm run seed` again. It asks LumoAuth about each relationship and prints the ones that are still missing.

### 4. Install dependencies and start Papertrail

#### Local development

```bash
npm --prefix web install
python3 -m venv api/.venv && api/.venv/bin/pip install -r api/requirements.txt
npm run dev
```

- Web app: `http://localhost:5173`
- FastAPI documents API: `http://localhost:8000` (health check at `http://localhost:8000/health`)

#### Docker Compose

```bash
docker compose up --build
```

## Walkthrough

1. Open `http://localhost:5173` and sign in as Maya Chen (`maya.chen@northwind-labs.example`) with the printed password. Select **Authorize** on the consent page.
2. Open **Q4 Launch Plan** inside **Q4 Launch**. In the relationship panel on the right, pick Liam Patel. LumoAuth denies `viewer`, because nothing connects him to this folder.
3. Select the share button of the **Q4 Launch** folder, keep the group `design-team` as `viewer`, and select **Record share & check LumoAuth**. Add the printed tuple in the portal, then select **Re-check with LumoAuth**. The panel now allows Liam.
4. In another browser profile, sign in as Liam Patel (`liam.patel@northwind-labs.example`). Open **Design Tokens v3** and select **Save changes**. The API answers `403`, because Liam is only a viewer.
5. Post a review note as Liam. His group gives him `papertrail.documents.comment`. The panel draws the path from Liam to `group:design-team`, to `viewer` of `folder:design-specs`, and to `viewer` of the document.
6. Select **Check everyone (viewer)**. The answers are allow for Maya, allow for Liam, and deny for Samira. The **How this works** panel shows the requests and the claims of your token.
7. As Maya, open **Brand Guidelines**, select **Share**, and send the sign-in link to Samira. Open the email, confirm the sign-in, and **Brand Guidelines** appears. The address `http://localhost:5173/?doc=design-tokens` shows her `403 Forbidden`.
8. As Maya, open the share dialog of **Q4 Launch** again and select **Remove**. Delete the tuple on the **Tuples** page of the portal, then select **Re-check with LumoAuth**. When Liam selects **Reload access**, **Q4 Launch Plan** shows `403 Forbidden`.

To try a passkey, select **Add passkey / Security** in the header and add one on the LumoAuth account page. Maya can then sign in with it.

## Automated verification

```bash
# Files, manifest and wiring, without an organization
npm run test:e2e:check

# Checks against your organization, then the walkthrough in a browser
npm install
npx playwright install chromium
npm run test:e2e
```

The live test signs in with the passwords in `.env` while `npm run dev` runs. Run it before you add a passkey to Maya or Liam. It does not open the email of the guest, and it changes no tuple.

## Limits

- LumoAuth has no REST endpoint that writes Zanzibar namespaces or tuples. Papertrail shows the exact tuple and the portal link when you create a folder or a document, share it, or remove a share. Access changes only when the tuple changes.
- Zanzibar has no operation that lists objects. Papertrail asks about all stored folders and documents in one AuthZEN batch, which holds at most 100 questions.
- `expand` names a group such as `group:design-team#member` without its members. Papertrail expands each group with a second call.
- The document store is a local SQLite file. A document that you do not know and a document that you may not open get the same `403` answer.

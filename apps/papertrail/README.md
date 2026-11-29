# Papertrail — ReBAC Document Collaboration (Northwind Labs)

Papertrail is a document workspace whose entire permission model runs on **LumoAuth Zanzibar relationships** (ReBAC) and **OpenID AuthZEN 1.0**, paired with passkeys, email-first magic-link guest invites, and hosted account self-service pages.

- **Authors** (Maya Chen) create folders and documents and share them with people or groups.
- **Teammates** (Liam Patel) inherit read access across every document inside a shared folder through `group:design-team#member`, and inherit review commenting through their LumoAuth group role.
- **External guests** (Samira Reyes) sign in through a single-use magic link and can open only the specific document shared with them.
- **Relationship Panel** sits beside every document, calls LumoAuth Zanzibar `expand`, draws the exact inheritance path, and replays `/authz/zanzibar/check` and AuthZEN `evaluations` for any chosen person.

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
| `seed/` | Node.js 20+ (zero deps) | Idempotent Admin API seed script creating the public SPA client, passkey/magic-link settings, three fictional users, `design-team` group + RBAC role, and `seed/zanzibar-blueprint.json`. |
| `api/` | FastAPI, `lumoauth[fastapi,verify]` | Verifies JWT access tokens locally via JWKS, enforces Zanzibar `check` and AuthZEN `evaluation` on every read/edit, expands userset trees to explain paths, and sends guest magic links. |
| `web/` | React, Vite, TypeScript, `@lumoauth/react` | Folder tree, document editor, share dialog, visual relationship path explainer, passkey/magic-link sign-in, first-run `ConfigCheck`, and interactive `HowThisWorks` panel. |
| `e2e/` | Node.js 20+ | Automated verification script (`--check` offline mode and live Zanzibar + AuthZEN + RBAC walkthrough). |

## Setup

### 1. Create your `.env` file

```bash
cp .env.example .env
```

Set `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` in `.env`. Create the API key in your organization portal at:

`https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys`

Grant the scopes listed in `.env.example` (runtime needs `authz:check`; seeding also needs `admin:*:read/write`). Make sure the administrator who creates the key holds `policies.view` so the API can call `expand` and check access for other users.

### 2. Run the idempotent seed script

```bash
npm run seed
```

Running `npm run seed` creates (and never duplicates if run again):
- Public PKCE OAuth client **Papertrail Web** (`accessTokenFormat: "jwt"`)
- Passkey sign-in (`passkey_enabled: true`) and magic-link sign-in (`magic_link_enabled: true`)
- Permission `papertrail.documents.comment`, role `design-reviewer`, and group `design-team`
- Three verified fictional users: Maya Chen (Author), Liam Patel (Teammate in `design-team`), and Samira Reyes (External Guest)
- `seed/zanzibar-blueprint.json` with the exact `group`, `folder`, and `document` schemas and initial tuples using the real LumoAuth user IDs

Paste the printed `.env` block into `.env`.

### 3. Add the Zanzibar namespaces and tuples in the portal

LumoAuth authors Zanzibar namespaces and relation tuples in the portal (there is no REST endpoint for writing general tuples). Check that your plan includes the **Fine-grained authorization** add-on in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix), then copy the three schemas and initial tuples from `seed/zanzibar-blueprint.json`:

1. Create namespaces `group`, `folder`, and `document` at `https://app.lumoauth.dev/orgs/<org>/portal/zanzibar/namespaces/create`.
2. Add the printed tuples at `https://app.lumoauth.dev/orgs/<org>/portal/zanzibar/tuples/create`.
3. Re-run `npm run seed` to verify that live checks pass for both direct owner (`document:design-tokens#owner@user:<maya>`) and inherited group viewer (`document:design-tokens#viewer@user:<liam>`).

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

1. Open `http://localhost:5173` and sign in as **Maya Chen** (`maya.chen@northwind-labs.example`) with a password or passkey. Click **Add passkey / Security** in the header to register a passkey on your LumoAuth account page.
2. Open **Q4 Launch Plan** inside **Q4 Launch** (`folder:launch-docs`). Use the **Relationship Panel** on the right to replay the `viewer` check as **Liam Patel** — LumoAuth denies it.
3. Click **Share** on **Q4 Launch**, choose **Group userset (`design-team#member`)** with relation `viewer`, and add the printed tuple in the LumoAuth portal. Click **Re-check with LumoAuth** — **Liam Patel** can now view **Q4 Launch Plan**.
4. Sign out and sign in as **Liam Patel** (`liam.patel@northwind-labs.example`). Open **Design Tokens v3**. Notice the read-only editor (clicking **Save changes** triggers a real `403 Forbidden` from FastAPI), post a review comment (allowed by `papertrail.documents.comment` via `design-team`), and inspect the visual path in the Relationship Panel: `user:liam -> member of group:design-team -> viewer of folder:design-specs -> parent of document:design-tokens`.
5. Click **Check everyone (viewer)** in the Relationship Panel to run one AuthZEN 1.0 batch evaluation across Maya, Liam, and Samira, and inspect the live HTTP requests and decoded JWT in the **How this works** panel.
6. Sign in as **Maya Chen**, open **Brand Guidelines**, click **Share**, and send a magic sign-in link to **Samira Reyes** (`samira.reyes@partner-studio.example`). When Samira opens the link, she lands directly on **Brand Guidelines** and is denied access to **Design Tokens v3**.
7. Remove the folder share tuple in the LumoAuth portal Tuples page and click **Reload access** as Liam — the document immediately returns `403 Forbidden`.

## Automated verification

```bash
# Offline manifest, structure, and wiring check
npm run test:e2e:check

# Live Zanzibar check, expand, AuthZEN batch, and group-RBAC verification
npm run test:e2e
```

# LumoAuth FastAPI Starter

A FastAPI service with sign-in routes, a CSRF guard for sign-out, and one protected API route. You can also generate this project with `lumo init --framework fastapi`.

## Setup

Copy `.env.example` to `.env`, fill in your values, then install the packages and start the server:

```bash
cp .env.example .env
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 3000
```

Or run from the root of the examples repository:

```bash
cd starters/fastapi && cp .env.example .env && python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt && uvicorn main:app --reload --port 3000
```

Then visit `http://localhost:3000`.

## Environment variables

`main.py` reads the `LUMO_*` variables that `lumo init` writes. It also accepts `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, `LUMOAUTH_CLIENT_ID`, and `LUMOAUTH_CLIENT_SECRET`.

| Variable | Description |
|---|---|
| `LUMO_BASE_URL` | Base URL of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_ORG_ID` | Your organization slug, for example `acme-corp`. |
| `LUMO_CLIENT_ID` | The client ID of your application. |
| `LUMO_CLIENT_SECRET` | Optional. The client secret of a confidential application. Leave it empty for a public (PKCE-only) client such as the Starter App. |
| `SESSION_SECRET` | The secret that Starlette `SessionMiddleware` uses to sign its session cookie. Use a random 32-byte hex value. |
| `APP_URL` | Optional. The public address of your app, for example `http://localhost:3000`. Register `APP_URL/` as a post-logout redirect URI on the client so that `/signout` returns here. |
| `SIGNOUT_ALLOWED_ORIGINS` | Optional. Comma-separated origins whose pages may send a `POST` request to `/signout` or `/auth/logout`. Leave it empty to allow only this app. |

## Routes

- `GET /`: uses `get_current_user` to redirect signed-out visitors to `/auth/login`, or shows the signed-in user with links to `/api/me` and `/signout`.
- `GET /api/me`: protected by `require_auth()`; returns the signed-in user profile as JSON, or `401` without a session.
- `GET /auth/login`: redirects to LumoAuth with Authorization Code + PKCE.
- `GET /auth/callback`: exchanges the authorization code for tokens, stores the session, and redirects back to `/`.
- `GET` / `POST /auth/logout`: clears only this app's session.
- `GET` / `POST /signout`: clears this app's session and redirects to LumoAuth's end-session endpoint.

The **Starter App** client already allows `http://localhost:3000/auth/callback` as a redirect URI. If you run on another port, register that port's `/auth/callback` on the client too.

## Sign out

`/auth/logout` from `lumoauth` ends only this app's session. The person stays signed in at LumoAuth, so the next `/auth/login` returns without asking for a password. The home page links to `/signout` instead. That route removes the router's data from the session and redirects the browser to LumoAuth's end-session endpoint. LumoAuth ends its session and redirects to `APP_URL/` (`http://localhost:3000/`).

Register that address on the client in the portal. Open the application's **Configuration** tab, expand **Logout**, enter `http://localhost:3000/` under **Post-logout redirect URIs**, and select **Save configuration**. The Starter App has no post-logout redirect URI. Without one, `/signout` still ends the LumoAuth session, and the browser stays on the LumoAuth signed-out page. In production, set `APP_URL` to your public address and register `APP_URL/`.

## Where the tokens are kept

The router stores the profile and the access, refresh, and ID tokens in Starlette's session cookie. Starlette signs the cookie with `SESSION_SECRET` and does not encrypt it, so anyone who holds the cookie can read the tokens. Serve the app over HTTPS in production; `https_only` turns on automatically when `APP_URL` starts with `https:`. The cookie is about 3,200 characters with the default scopes, and browsers reject a cookie above 4,096 bytes, so request only the scopes that you need.

## Sign-out protection

Another site must not be able to sign the person out (logout CSRF), so `/signout` and `/auth/logout` check where each request comes from:

- A `GET` request from this app's own pages (a click on **Sign out**) or a typed address signs out at once. A `GET` request from another site, or from a browser that omits `Sec-Fetch-Site`, returns a confirmation page with the question "Do you want to sign out?" and a **Sign out** button. That page changes nothing.
- A `POST` request signs out only when its `Origin` matches this app (`APP_URL`), or, without `Origin` (or with `Origin: null`, which a page with `Referrer-Policy: no-referrer` sends), when `Sec-Fetch-Site` is `same-origin`. Anything else gets `403`.

To let pages on another trusted origin send a `POST` sign-out request, list it in `SIGNOUT_ALLOWED_ORIGINS` (comma-separated, empty by default). Keep `APP_URL` set to the public address of the app because the guard compares origins against it.

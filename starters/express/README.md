# LumoAuth Express Starter

An Express service with sign-in routes, a CSRF guard for sign-out, and one protected API route. You can also generate this project with `lumo init --framework express`.

## Setup

Copy `.env.example` to `.env`, fill in your values, then install and start the server:

```bash
cp .env.example .env
npm install
npm start
```

Or run from the root of the examples repository:

```bash
cd starters/express && cp .env.example .env && npm install && npm start
```

## Environment variables

`server.js` reads the `LUMO_*` variables that `lumo init` writes. It also accepts `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, `LUMOAUTH_CLIENT_ID`, and `LUMOAUTH_CLIENT_SECRET`.

| Variable | Description |
|---|---|
| `LUMO_BASE_URL` | Base URL of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_ORG_ID` | Your organization slug, for example `acme-corp`. |
| `LUMO_CLIENT_ID` | The client ID of your application. |
| `LUMO_CLIENT_SECRET` | Optional. The client secret of a confidential application. Leave it empty for a public (PKCE-only) client such as the Starter App. |
| `SESSION_SECRET` | The secret that `express-session` uses to sign its session cookie. Use a random 32-byte hex value. |
| `PORT` | Optional. The port that the server listens on. Default: `3000`. |
| `APP_URL` | Optional. The public address of your app, for example `http://localhost:3000`. |
| `SIGNOUT_ALLOWED_ORIGINS` | Optional. Comma-separated origins whose pages may send a `POST` request to `/auth/logout`. Leave it empty to allow only this app. |

## Routes

- `GET /`: redirects signed-out visitors to `/auth/login`, or shows the signed-in user and links to `/api/me` and `/auth/logout`.
- `GET /api/me`: protected by `requireAuth()`; returns `req.user` as JSON or `401` without a session.
- `GET /auth/login`: redirects to LumoAuth with Authorization Code + PKCE.
- `GET /auth/callback`: exchanges the code for tokens, stores the session, and redirects back to `/`.
- `GET` / `POST /auth/logout`: clears the session, revokes the refresh token, and ends the LumoAuth session.

The **Starter App** client already allows `http://localhost:3000/auth/callback` as a redirect URI. To use a client of your own, create it in the portal under **Applications -> New application** with that redirect URI and the grant types `authorization_code,refresh_token`. Then set `LUMO_CLIENT_ID` (and `LUMO_CLIENT_SECRET` for a confidential client) in `.env`.

## Sign out

`/auth/logout` clears the app's session, revokes the refresh token, and redirects the browser to the LumoAuth end-session endpoint. LumoAuth ends the session and redirects to `APP_URL/` (`http://localhost:3000/`).

Register that address on the client in the portal. Open the application's **Configuration** tab, expand **Logout**, enter `http://localhost:3000/` under **Post-logout redirect URIs**, and select **Save configuration**. The Starter App has no post-logout redirect URI. Without one, sign-out still ends the LumoAuth session, and the browser stays on the LumoAuth signed-out page.

Keep `APP_URL` an absolute address: with a relative path, `@lumoauth/express` clears only the app's session and the person stays signed in at LumoAuth. In production, set `APP_URL` to your public address and register `APP_URL/` on the client.

## Sign-out protection

Another site must not be able to sign the person out (logout CSRF), so `/auth/logout` checks where each request comes from:

- A `GET` request from this app's own pages (a click on **Sign out**) or a typed address signs out at once. A `GET` request from another site, or from a browser that omits `Sec-Fetch-Site`, returns a confirmation page with the question "Do you want to sign out?" and a **Sign out** button. That page changes nothing.
- A `POST` request signs out only when its `Origin` matches this app (`APP_URL`), or, without `Origin` (or with `Origin: null`, which a page with `Referrer-Policy: no-referrer` sends), when `Sec-Fetch-Site` is `same-origin`. Anything else gets `403`.

To let pages on another trusted origin send a `POST` sign-out request, list it in `SIGNOUT_ALLOWED_ORIGINS` (comma-separated, empty by default). Keep `APP_URL` set to the public address of the app because the check compares origins against it.

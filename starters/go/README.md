# LumoAuth Go Starter

A Go service on `chi` with sign-in routes, a CSRF guard for sign-out, and one protected API route.

## Setup

Copy `.env.example` to `.env`, fill in your values, then download dependencies and start the server:

```bash
cp .env.example .env
go mod tidy
go run .
```

Or run from the root of the examples repository:

```bash
cd starters/go && cp .env.example .env && go mod tidy && go run .
```

Fill in `.env` before you start the server. The client ID of the **Starter App** is in the portal under **Applications**.

Visit `http://localhost:3000`. `/auth/login` redirects to LumoAuth. After sign-in, the SDK sets an encrypted session cookie, and `lumoauth.UserFromContext(ctx)` returns the signed-in user.

## The version from the CLI

`lumo init --framework go` writes a smaller project without `signout.go`. It pins an older release of `lumo-auth-go`, whose session cookie is too small for the tokens, so the sign-in fails with status 500. Run `go get github.com/lumoauth/lumo-auth-go@latest && go mod tidy` in that project before the first start.

## Environment variables

`main.go` reads the `LUMO_*` variables. It also accepts `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, `LUMOAUTH_CLIENT_ID`, and `LUMOAUTH_CLIENT_SECRET`.

| Variable | Description |
|---|---|
| `LUMO_BASE_URL` | Base URL of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_ORG_ID` | Your organization slug, for example `acme-corp`. |
| `LUMO_CLIENT_ID` | The client ID of your application. |
| `LUMO_CLIENT_SECRET` | Optional. The client secret of a confidential application. Leave it empty for a public (PKCE-only) client such as the Starter App. |
| `SESSION_SECRET` | The secret that `lumo-auth-go` uses to derive the encryption and signing keys for the session cookie. Use a random 32-byte hex value. |
| `PORT` | Optional. The port that the server listens on. Default: `3000`. |
| `APP_URL` | Optional. The public address of your app, for example `http://localhost:3000`. |
| `SIGNOUT_ALLOWED_ORIGINS` | Optional. Comma-separated origins whose pages may send a `POST` request to `/signout` or `/auth/logout`. Leave it empty to allow only this app. |

When you deploy behind HTTPS, set `APP_URL` to your `https://` address (or set `APP_ENV=production`) so that the session cookie carries the `Secure` attribute.

## Routes

- `GET /`: redirects signed-out visitors to `/auth/login`, or shows the signed-in user and links to `/api/me` and `/signout`.
- `GET /api/me`: protected by `RequireAuth`; returns the signed-in user as JSON or `401` without a session.
- `GET /auth/login`: redirects to LumoAuth with Authorization Code + PKCE.
- `GET /auth/callback`: exchanges the code for tokens, stores the encrypted session cookie, and redirects back to `/`.
- `GET` / `POST /signout` and `/auth/logout`: revokes the refresh token, clears the session cookies, and ends the LumoAuth session.

The **Starter App** client already allows `http://localhost:3000/auth/callback` as a redirect URI. To use a client of your own, create it in the portal under **Applications**, **New application** with that redirect URI. Then set `LUMO_CLIENT_ID` (and `LUMO_CLIENT_SECRET` for a confidential client) in `.env`.

`lumo-auth-go` encrypts and signs session cookies with keys derived from `SESSION_SECRET`, and splits sessions that exceed 3,800 bytes across multiple cookies (`lumo_session`, `lumo_session.1`, and so on). Sign-in works with default JWT access tokens without extra portal settings.

## Sign out

`/signout` and `/auth/logout` clear the app's session cookies, revoke the refresh token, and redirect the browser to the LumoAuth end-session endpoint. LumoAuth ends its session and redirects to `APP_URL/` (`http://localhost:3000/`).

Register that address on the client in the portal. Open the application's **Configuration** tab, expand **Logout**, enter `http://localhost:3000/` under **Post-logout redirect URIs**, and select **Save configuration**. The Starter App has no post-logout redirect URI. Without one, sign-out still ends the LumoAuth session, and the browser stays on the LumoAuth signed-out page. In production, set `APP_URL` to your public address and register `APP_URL/` on the client.

## Sign-out protection

Another site must not be able to sign the person out (logout CSRF), so `signOutGuard` in `signout.go` checks where each request to `/signout` or `/auth/logout` comes from:

- A `GET` request from this app's own pages (a click on **Sign out**) or a typed address signs out at once. A `GET` request from another site, or from a browser that omits `Sec-Fetch-Site`, returns a confirmation page with the question "Do you want to sign out?" and a **Sign out** button. That page changes nothing.
- A `POST` request signs out only when its `Origin` matches this app (`APP_URL`), or, without `Origin` (or with `Origin: null`, which a page with `Referrer-Policy: no-referrer` sends), when `Sec-Fetch-Site` is `same-origin`. Anything else gets `403`.

To let pages on another trusted origin send a `POST` sign-out request, list it in `SIGNOUT_ALLOWED_ORIGINS` (comma-separated, empty by default). Keep `APP_URL` set to the public address of the app because the check compares origins against it.

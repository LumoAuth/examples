# LumoAuth Express starter

An Express service with sign-in routes and one protected API route. `lumo init --framework express` creates the same project, apart from the changes under [Differences from `lumo init`](#differences-from-lumo-init).

## Before you start

Every new organization has an application with the name **Starter App**. It allows the redirect URI `http://localhost:3000/auth/callback`. Copy its client ID from **Applications** in the portal. It has no client secret.

The Starter App has no post-logout redirect URI. Open its **Configuration** tab, enter `http://localhost:3000/` under **Logout**, **Post-logout redirect URIs**, and click **Save configuration**. Without it, sign-out ends on a LumoAuth page and not in your app.

## Run it

From the root of the examples repository:

```bash
cd starters/express
cp .env.example .env
```

Fill in `.env`, then start the app:

```bash
npm install
npm start
```

Open `http://localhost:3000`. The app sends you to the sign-in page of your organization.

## Environment variables

| Variable | Description |
|---|---|
| `LUMO_BASE_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMO_CLIENT_ID` | The client ID of your application. |
| `LUMO_CLIENT_SECRET` | Optional. The client secret of an application of the type **Web application**. Leave it empty for the Starter App. |
| `SESSION_SECRET` | The secret that signs the session cookie of `express-session`. Use a random 32-byte hex value, for example from `openssl rand -hex 32`. |
| `PORT` | Optional. The port of the server. Default: `3000`. |

## Routes

- `GET /`: sends a signed-out visitor to `/auth/login`, or greets the signed-in person.
- `GET /api/me`: returns the profile of the signed-in person as JSON, or `401` without a session.
- `GET /auth/login`: redirects to LumoAuth with Authorization Code and PKCE.
- `GET /auth/callback`: exchanges the code for tokens, stores the session, and redirects to `/`.
- `GET` and `POST /auth/logout`: clears the session, revokes the refresh token, and ends the LumoAuth session.

## Sign out

Sign-out clears the session of the app, revokes the refresh token and ends the LumoAuth session. The person must sign in again afterwards.

Another site cannot sign the person out. A link on another site leads to a page that asks first, and a form on another site gets `403`.

## In production

Set `NODE_ENV=production` behind one proxy that ends HTTPS. The proxy must set `X-Forwarded-Proto` and `X-Forwarded-Host` itself, and the browser then sends the session cookie over HTTPS only. Register `https://app.example.com/auth/callback` as a redirect URI and `https://app.example.com/` as a post-logout redirect URI, with your own address.

`express-session` keeps the sessions in memory, so they are gone after a restart. Choose a [session store](https://expressjs.com/en/resources/middleware/session.html#compatible-session-stores) before you go live.

## Differences from `lumo init`

- `server.js` escapes the email address before it goes into the page. An email address can contain `<` and `>`.
- `server.js` trusts one proxy when `NODE_ENV` is `production`. Behind a proxy that ends HTTPS, the redirect URI otherwise starts with `http:`.
- `package.json` asks for a newer `@lumoauth/express`, and `.env.example` lists the settings.

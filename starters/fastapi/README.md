# LumoAuth FastAPI starter

A FastAPI service with sign-in routes and one protected API route. `lumo init --framework fastapi` creates the same project, apart from the changes under [Differences from `lumo init`](#differences-from-lumo-init).

## Before you start

Every new organization has an application with the name **Starter App**. It allows the redirect URI `http://localhost:3000/auth/callback`. Copy its client ID from **Applications** in the portal. It has no client secret.

The Starter App has no post-logout redirect URI. Open its **Configuration** tab, enter `http://localhost:3000/` under **Logout**, **Post-logout redirect URIs**, and click **Save configuration**. Without it, sign-out ends on a LumoAuth page and not in your app.

## Run it

From the root of the examples repository:

```bash
cd starters/fastapi
cp .env.example .env
```

Fill in `.env`, then start the app:

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 3000
```

Open `http://localhost:3000`. The app sends you to the sign-in page of your organization.

## Environment variables

| Variable | Description |
|---|---|
| `LUMO_BASE_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMO_CLIENT_ID` | The client ID of your application. |
| `LUMO_CLIENT_SECRET` | Optional. The client secret of an application of the type **Web application**. Leave it empty for the Starter App. |
| `SESSION_SECRET` | The secret that signs the session cookie of Starlette `SessionMiddleware`. Use a random 32-byte hex value, for example from `openssl rand -hex 32`. |
| `SESSION_HTTPS_ONLY` | Optional. Set it to `true` in production, so that the browser sends the session cookie over HTTPS only. |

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

Set `SESSION_HTTPS_ONLY=true`, and tell Uvicorn the address of the proxy that ends HTTPS. Uvicorn then reads the public address from the headers of the proxy:

```bash
uvicorn main:app --port 3000 --forwarded-allow-ips 10.0.0.5
```

Register `https://app.example.com/auth/callback` as a redirect URI and `https://app.example.com/` as a post-logout redirect URI, with your own address.

The session cookie holds the profile and the tokens. `SESSION_SECRET` signs the cookie and does not encrypt it, so a person who has the cookie can read the tokens. The cookie has about 3,200 characters with the default scopes, and browsers refuse a cookie above 4,096 bytes. Ask only for the scopes that you need.

The session lasts as long as its cookie, which is 14 days. The app does not ask LumoAuth again in that time, so a person that you block in LumoAuth keeps the session. Set `max_age` of `SessionMiddleware` to a shorter time if that is too long.

## Differences from `lumo init`

- `main.py` escapes the email address before it goes into the page. An email address can contain `<` and `>`.
- `main.py` reads `SESSION_HTTPS_ONLY`, so that the session cookie can be limited to HTTPS.
- `requirements.txt` asks for a newer `lumoauth`, and `.env.example` lists the settings.

# Flask starter

A Flask app with LumoAuth sign-in, sessions on the server, and a permission check.

## What you get

- Sign-in on the server with the authorization code flow, PKCE, `state` and `nonce`.
- Tokens in a session on the server, with Flask-Session. The browser holds only a random session key.
- A protected page with `@login_required`, `/profile`, and a page with `@permission_required("documents.edit")`, `/editor`.
- Token refresh before each request, before the access token expires.
- A sign-out that also ends the LumoAuth session. Flask-WTF checks a CSRF token, so another site cannot start it.

## Portal setup

1. Open **Applications** and click **New application**. Choose **Web application**, enter `http://localhost:3000/auth/callback` as the **Redirect URI**, and click **Create application**.
2. Copy the client ID and the client secret. The portal shows the secret only once.
3. Click **Open application**. On the **Configuration** tab, open **Logout**. Enter `http://localhost:3000/` under **Post-logout redirect URIs**, with the slash at the end, and click **Save configuration**. Without it, sign-out ends on a LumoAuth page and not in your app.

## Run it

From the root of the examples repository:

```bash
cd starters/flask
cp .env.example .env
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
flask run --port 3000
```

Put the values in `.env` before you start the app. The comments in `.env.example` show how to generate `SECRET_KEY`.

Open `http://localhost:3000` and click **Sign in**. The first time, LumoAuth asks you to let the application read your profile: click **Authorize**. The start page then shows your email address.

## Settings

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMOAUTH_CLIENT_ID` | The client ID of your application. |
| `LUMOAUTH_CLIENT_SECRET` | The client secret of your application. Leave it empty for a public (PKCE-only) client such as the Starter App. |
| `SECRET_KEY` | Signs the CSRF token of the forms: a random value of at least 32 characters. |
| `APP_URL` | The address of the app, for example `http://localhost:3000`. |

## Routes

- `/`: shows the signed-in person, or a link to sign in.
- `/profile`: needs a session. A signed-out visitor goes to the sign-in.
- `/editor`: needs the permission `documents.edit`. Other people get `403`.
- `GET /auth/login`: starts the sign-in.
- `GET /auth/callback`: completes the sign-in.
- `POST /auth/logout`: ends the session of the app and the LumoAuth session.

## Try the permission

A new organization has no permission `documents.edit`, so `/editor` first answers `403`. To open it for yourself:

1. Open **Access control**, **Roles & permissions**, **Permissions**, and click **Create custom permission**. Enter the resource `documents`, the action `edit` and a display name, and click **Create Permission**.
2. Open **Roles** and click **Create role**. Give the role a name, select the permission, and click **Create role**.
3. Open your user under **Identity**, **Users**. Select the role on the **Roles** tab, and click **Save changes**.

Open `/editor` again. You do not need to sign in again, because LumoAuth answers for each request.

## Production

```bash
gunicorn app:app --bind localhost:3000 --threads 8
```

Set `APP_URL` to the public `https` address of the app, and register its redirect URI and post-logout redirect URI on the application. The cookies then get the `Secure` attribute.

## Limits

- The sessions are files in `.sessions`. With several servers, give Flask-Session a shared store such as Redis.
- The refresh is shared within one process, so the command above starts one worker with threads. A refresh token works once. With several processes, put a lock around the refresh in the store of the sessions.

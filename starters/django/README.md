# Django starter

A Django project with LumoAuth sign-in, Django users, and a permission check.

## What you get

- Sign-in on the server with the authorization code flow, PKCE, `state` and `nonce`.
- A Django user for each person, so `request.user` and `LoginRequiredMiddleware` work as usual. Every view needs a sign-in unless it has `@login_not_required`.
- Tokens in Django's session in the database. The browser holds only a random session key.
- A protected page, `/profile`, and a page with `@permission_required("documents.edit")`, `/editor`.
- Token refresh in a middleware. A database lock lets only one request refresh, also with several processes.
- A sign-out that also ends the LumoAuth session. Django's CSRF protection stops other sites from starting it.

## Portal setup

1. Open **Applications** and click **New application**. Choose **Web application**, enter `http://localhost:3000/auth/callback` as the **Redirect URI**, and click **Create application**.
2. Copy the client ID and the client secret. The portal shows the secret only once.
3. Click **Open application**. On the **Configuration** tab, open **Logout**. Enter `http://localhost:3000/` under **Post-logout redirect URIs**, with the slash at the end, and click **Save configuration**. Without it, sign-out ends on a LumoAuth page and not in your app.

## Run it

From the root of the examples repository:

```bash
cd starters/django
cp .env.example .env
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver localhost:3000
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
| `SECRET_KEY` | The secret key of Django: a random value of at least 50 characters. |
| `APP_URL` | The address of the app, for example `http://localhost:3000`. Django accepts requests for this host only. |
| `DEBUG` | `true` shows detailed error pages. Leave it empty in production. |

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
gunicorn starter.wsgi --bind localhost:3000 --workers 2 --threads 4
```

Set `APP_URL` to the public `https` address of the app, and register its redirect URI and post-logout redirect URI on the application. The cookies then get the `Secure` attribute. Leave `DEBUG` empty.

## Limits

- The starter uses SQLite, which locks the whole file during a refresh. Use PostgreSQL in production: the same code then locks one session.
- Run `python manage.py clearsessions` from time to time. It deletes expired sessions.
- Give gunicorn threads, as in the command above. A browser opens spare connections, and each of them can block a worker that has no threads.

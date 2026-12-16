# Nuxt starter

A Nuxt app that signs people in on its Nitro server and checks a permission.

## What you get

- Sign-in on the Nitro server with the authorization code flow, PKCE, `state` and `nonce`.
- A session in an encrypted cookie that scripts cannot read. The page data of Nuxt holds no token.
- A protected page, `/profile`, and a page for people who hold the permission `documents.edit`, `/editor`. The API routes on the server check the session and the permission, so the data is protected and not only the pages.
- Token refresh in a server middleware, before the access token expires.
- A sign-out that also ends the LumoAuth session, and that another site cannot start.

## Portal setup

1. Open **Applications** and click **New application**. Choose **Web application**, enter `http://localhost:3000/auth/callback` as the **Redirect URI**, and click **Create application**.
2. Copy the client ID and the client secret. The portal shows the secret only once.
3. Click **Open application**. On the **Configuration** tab, open **Logout**. Enter `http://localhost:3000/` under **Post-logout redirect URIs**, with the slash at the end, and click **Save configuration**. Without it, sign-out ends on a LumoAuth page and not in your app.

## Run it

From the root of the examples repository:

```bash
cd starters/nuxt
cp .env.example .env
npm install
npm run dev
```

Put the values in `.env` before you start the app. The comments in `.env.example` show how to generate `NUXT_SESSION_PASSWORD`.

Open `http://localhost:3000` and click **Sign in**. The first time, LumoAuth asks you to let the application read your profile: click **Authorize**. The start page then shows your email address.

## Settings

| Variable | Value |
|---|---|
| `NUXT_LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `NUXT_LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `NUXT_LUMOAUTH_CLIENT_ID` | The client ID of your application. |
| `NUXT_LUMOAUTH_CLIENT_SECRET` | The client secret of your application. Leave it empty for a public (PKCE-only) client such as the Starter App. |
| `NUXT_SESSION_PASSWORD` | The key material of the encrypted session cookie: at least 32 random characters. |
| `NUXT_APP_URL` | The address of the app, for example `http://localhost:3000`. |
| `PORT` | The port of the production server. |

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
npm run build
npm start
```

Set `NUXT_APP_URL` to the public `https` address of the app, and register its redirect URI and post-logout redirect URI on the application. The cookies then get the `Secure` attribute.

## Limits

- The tokens are in the encrypted cookie. After a sign-out, the refresh token no longer works. A copy of the cookie that somebody took before still opens `/profile` until the access token expires, one hour by default. Keep sessions in a store on the server if you need to end them at once.
- The refresh is shared within one server process. A refresh token works once, so with several servers keep the sessions in a shared store, with a lock around the refresh.

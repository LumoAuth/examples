# NestJS starter

A NestJS API with guards for LumoAuth access tokens and permissions.

## What you get

- Two global guards. Every route needs an access token unless it has `@Public()`.
- A check of the access token on every protected route: signature, issuer, audience and expiry.
- `401` with a `WWW-Authenticate` header for a missing or wrong token.
- `@RequirePermission('documents.edit')`, which answers `403` for a person without the permission. LumoAuth answers for each request.
- `npm run token`, which signs you in and prints an access token for `curl`.

## Portal setup

1. Open **Developer tools**, **API keys**, and create a key with the permission `authz:check`. The API uses it to ask LumoAuth about the person that a token names.
2. Open **Applications**, **Starter App**. On the **Configuration** tab, turn on **Device flow** under **Grant types**, and click **Save configuration**. Copy the client ID. Only `npm run token` uses this application.

## Run it

From the root of the examples repository:

```bash
cd starters/nestjs
cp .env.example .env
npm install
npm run dev
```

Put the values in `.env` before you start the server.

In a second terminal, get a token and call the API. The script prints a link: open it, sign in, and approve the request.

```bash
TOKEN=$(npm run --silent token)

curl -i http://localhost:3000/me                                                     # 401
curl -i http://localhost:3000/me -H "Authorization: Bearer $TOKEN"                   # 200
curl -i -X PUT http://localhost:3000/documents/7 -H "Authorization: Bearer $TOKEN"   # 403
```

The token is for this API because the script asks for it with `resource`. Your own client does the same when it signs a person in.

## Settings

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMOAUTH_API_KEY` | An API key of your organization with the permission `authz:check`. |
| `API_AUDIENCE` | The address of this API. A token is accepted only when its audience is this value. |
| `PORT` | The port that the server listens on. |
| `LUMOAUTH_CLIENT_ID` | Only for `npm run token`: the client ID of a public application with the device flow, such as the Starter App. |

## Routes

- `GET /`: for everybody.
- `GET /me`: needs an access token. Returns the ID of the person.
- `PUT /documents/:id`: needs an access token of a person who holds `documents.edit`.

## Try the permission

A new organization has no permission `documents.edit`, so the last request gets `403`. To open it for yourself:

1. Open **Access control**, **Roles & permissions**, **Permissions**, and click **Create custom permission**. Enter the resource `documents`, the action `edit` and a display name, and click **Create Permission**.
2. Open **Roles** and click **Create role**. Give the role a name, select the permission, and click **Create role**.
3. Open your user under **Identity**, **Users**. Select the role on the **Roles** tab, and click **Save changes**.

Send the last request again, with the same token. The answer is now `200`.

## Production

```bash
npm run build
npm start
```

Set `API_AUDIENCE` to the public address of the API. Clients then ask for a token with this address as `resource`.

## Limits

- A token stays valid until it expires, also after a sign-out. Keep access tokens short.
- An application's own token has no person in it. `/me` answers `200` for such a token, and `PUT /documents/7` answers `403`.

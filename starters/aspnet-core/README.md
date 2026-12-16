# LumoAuth ASP.NET Core Starter

An ASP.NET Core (.NET 10) app with cookie sign-in through OpenID Connect, bearer authentication for its API, a live `.RequirePermission("documents.edit")` endpoint, a protected sign-out, and a LumoAuth health check.

## Prerequisites

- The .NET 10 SDK.
- A trusted development certificate for `https://localhost:5001`:

  ```bash
  dotnet dev-certs https --trust
  ```

- A confidential web application in your LumoAuth organization (**Applications**, **New application**, type **Web application**) with:
  - **Redirect URI**: `https://localhost:5001/signin-lumoauth`
  - **Post-logout redirect URI** (in the tab **Configuration**, under **Logout**): `https://localhost:5001/signout-callback-lumoauth`

## Setup

Copy `.env.example` to `.env`, fill in your values, load them into your shell, and start the app:

```bash
cp .env.example .env
set -a && . ./.env && set +a
dotnet run
```

Or run from the root of the examples repository:

```bash
cd starters/aspnet-core && cp .env.example .env && set -a && . ./.env && set +a && dotnet run
```

You can also store the settings in `appsettings.json` under the `LumoAuth` section, or with `dotnet user-secrets`:

```bash
dotnet user-secrets init
dotnet user-secrets set "LumoAuth:OrgId" "acme-corp"
dotnet user-secrets set "LumoAuth:Login:ClientId" "your_client_id"
dotnet user-secrets set "LumoAuth:Login:ClientSecret" "your_client_secret"
```

## Settings

`appsettings.json` defines the `LumoAuth` configuration section with `"CredentialOptional": true`. `LumoAuth:BaseUrl`, `LumoAuth:OrgId`, and `LumoAuth:ApiKey` fall back to `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, and `LUMOAUTH_API_KEY`. `Program.cs` also reads `LUMOAUTH_CLIENT_ID` and `LUMOAUTH_CLIENT_SECRET` when `LumoAuth:Login` is blank.

| Environment variable | `appsettings.json` key | Description |
|---|---|---|
| `LUMOAUTH_URL` | `LumoAuth:BaseUrl` | Base URL of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | `LumoAuth:OrgId` | Your organization slug, for example `acme-corp`. |
| `LUMOAUTH_CLIENT_ID` | `LumoAuth:Login:ClientId` | The client ID of a confidential web application. |
| `LUMOAUTH_CLIENT_SECRET` | `LumoAuth:Login:ClientSecret` | The client secret of that confidential application. |
| `LUMOAUTH_API_KEY` | `LumoAuth:ApiKey` | Optional. An organization API key (`lmk_…`) for backend calls made with the app's own credential. |
| `APP_URL` | — | Optional. The address that the app listens on. Default: `https://localhost:5001`. |

## Routes

- `GET /`: public home page showing the signed-in user and a sign-out form, or a link to `/signin`.
- `GET /signin`: redirects the browser to the LumoAuth hosted sign-in page with PKCE and returns to `/dashboard`.
- `GET /dashboard`: protected browser page behind `.RequireAuthorization()`.
- `GET /api/me`: API route protected by `LumoAuthDefaults.BearerScheme`. Returns `401` with `WWW-Authenticate: Bearer realm="LumoAuth"` when no bearer token is sent.
- `PUT /documents/{id}`: API route for bearer tokens, with `.RequirePermission("documents.edit")`. Checks the permission live against LumoAuth and returns `403` when the caller lacks it.
- `/signout`: ends both the cookie session and the LumoAuth session. A `POST` without a valid antiforgery token gets `403`. A `GET` from another site gets a page that asks for confirmation.
- `GET /health`: runs the LumoAuth health check registered by `AddHealthChecks().AddLumoAuth()`.

## Calling the API with a bearer token

The protected routes need an access token and the permission `documents.edit`. Set both up in the portal:

1. Open **Access control**, **Roles & permissions**, **Permissions**. Create a custom permission with the resource `documents` and the action `edit`.
2. Create a role that holds this permission.
3. Open **Identity**, **Users**, and create a user with this role. Create a second user without it.
4. Open **Applications**, **Test login**, click **Start test login** and sign in as one of the users. Copy `access_token` from the answer.

```bash
curl -i -H "Authorization: Bearer $ACCESS_TOKEN" https://localhost:5001/api/me
curl -i -X PUT -H "Authorization: Bearer $ACCESS_TOKEN" https://localhost:5001/documents/doc-1
```

## One app, two kinds of callers

`RequirePermission` checks with the token of the caller that ASP.NET Core authenticates by default. The scheme `Caller` in `Program.cs` therefore selects the bearer token when the request has an `Authorization` header, and the session otherwise.

## Limits

- Request the tokens for this API without the `resource` parameter. A token that names an API as its audience passes `/api/me`, and `PUT /documents/{id}` answers `403` for it.
- The app keeps the data of a sign-in that is under way in its own memory. Register a shared `IDistributedCache` when the app runs on more than one server.

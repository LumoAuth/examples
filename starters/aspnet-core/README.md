# LumoAuth ASP.NET Core Starter

An ASP.NET Core (.NET 10) app with cookie sign-in through OpenID Connect, bearer authentication for its API, a live `.RequirePermission("documents.edit")` endpoint, antiforgery-protected sign-out, and a LumoAuth health check.

## Prerequisites

- The .NET 10 SDK.
- A trusted development certificate for `https://localhost:5001`:

  ```bash
  dotnet dev-certs https --trust
  ```

- A confidential web application in your LumoAuth organization (**Applications -> New application -> Web application**) with:
  - **Redirect URI**: `https://localhost:5001/signin-lumoauth`
  - **Post-logout redirect URI** (under **Configuration -> Logout**): `https://localhost:5001/signout-callback-lumoauth`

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
- `PUT /documents/{id}`: protected by `.RequirePermission("documents.edit")`. Checks the permission live against LumoAuth and returns `403` when the caller lacks it.
- `POST /signout`: validates the ASP.NET Core antiforgery token, then ends both the cookie session and the LumoAuth session. Returns `403` without a valid token.
- `GET /health`: runs the LumoAuth health check registered by `AddHealthChecks().AddLumoAuth()`.

## Notes

- **Short `state` values**: ASP.NET Core's default OpenID Connect `state` parameter is around 400 characters, while LumoAuth allows at most 255 characters. `ShortState` in `Program.cs` stores the sign-in properties in memory for 15 minutes and sends a 32-character key instead. For multi-instance deployments, move that state to a shared `IDistributedCache`.
- **Sign-out protection**: `POST /signout` checks an ASP.NET Core antiforgery token so that another site cannot sign a user out, and passes both `LumoAuthDefaults.CookieScheme` and `LumoAuthDefaults.OpenIdConnectScheme` to `Results.SignOut` so that both the app session and the LumoAuth session end.

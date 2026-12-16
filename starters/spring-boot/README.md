# LumoAuth Spring Boot Starter

A minimal Spring Boot 4 application with LumoAuth sign-in configured in `application.yml` and bearer-token verification for API routes. It also includes `@RequirePermission("documents.edit")` on a controller method, OpenID Connect sign-out, and the `/actuator/health/lumoauth` health indicator.

## Prerequisites

- Java 17 or later and Maven 3.6.3 or later.
- A LumoAuth organization and an OAuth application in the LumoAuth portal.
  - Register `http://localhost:8080/login/oauth2/code/lumoauth` as a redirect URI.
  - Register `http://localhost:8080/` in the tab **Configuration**, under **Logout**, **Post-logout redirect URIs**, so that sign-out returns to the home page.
- Optional for `@RequirePermission` in browser sessions: an organization API key with the `authz:check` scope.

## Setup

Copy `.env.example` to `.env`, fill in your values, load the file into your shell, and start the application:

```bash
cp .env.example .env
set -a && source .env && set +a
mvn spring-boot:run
```

Or run from the root of the examples repository:

```bash
cd starters/spring-boot
cp .env.example .env
set -a && source .env && set +a
mvn spring-boot:run
```

## Environment variables

| Variable | Property in `application.yml` | Description |
|---|---|---|
| `LUMOAUTH_URL` | `lumoauth.url` | Base URL of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | `lumoauth.org-id` | Your organization slug, for example `acme-corp`. |
| `LUMOAUTH_CLIENT_ID` | `lumoauth.login.client-id` | The client ID of your OAuth application. Setting it turns on sign-in and the default filter chain. |
| `LUMOAUTH_CLIENT_SECRET` | `lumoauth.login.client-secret` | Optional. The client secret of a confidential application. Leave it empty for a public (PKCE-only) application. |
| `LUMOAUTH_API_KEY` | `lumoauth.api-key` | Optional. An organization API key (`lmk_…`) with the `authz:check` scope. Needed when `@RequirePermission` checks a browser session; bearer-token requests check permissions under the caller's token. |
| `SERVER_PORT` | `server.port` | Optional. The port that Spring Boot listens on. Default: `8080`. |

## Routes

- `GET /`: public page (in `lumoauth.login.permit-all`) that shows a **Sign in** link or the signed-in user with links to `/dashboard`, `/api/me`, `/actuator/health/lumoauth`, and `/logout`.
- `GET /dashboard`: protected page that redirects signed-out browsers to `/oauth2/authorization/lumoauth`.
- `GET /api/me`: protected API route that accepts either a browser session or a LumoAuth bearer token and returns the caller's `sub` and authorities as JSON.
- `PUT /api/documents/{id}`: guarded by `@RequirePermission("documents.edit")`; returns `403` when the caller lacks the permission.
- `GET /actuator/health/lumoauth`: reports whether the configured LumoAuth organization answers.
- `GET` / `POST /logout`: Spring Security shows a confirmation form for sign-out on `GET`, ends the local session on `POST`, and redirects the browser to LumoAuth's end-session endpoint so that both sessions end.

## Calling the API with a bearer token

The protected routes need an access token and the permission `documents.edit`. Set both up in the portal:

1. Open **Access control**, **Roles & permissions**, **Permissions**. Create a custom permission with the resource `documents` and the action `edit`.
2. Create a role that holds this permission.
3. Open **Identity**, **Users**, and create a user with this role. Create a second user without it.
4. Open **Applications**, **Test login**, click **Start test login** and sign in as one of the users. Copy `access_token` from the answer.

```bash
curl -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:8080/api/me
curl -X PUT -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:8080/api/documents/doc-1
```

## Limits

- Request the tokens for this API without the `resource` parameter. A token that names an API as its audience passes `/api/me`, and `PUT /api/documents/{id}` answers `403` for it.
- A browser session needs `LUMOAUTH_API_KEY` for the permission check, and the CSRF token of Spring Security for the `PUT` request. A bearer token needs neither.

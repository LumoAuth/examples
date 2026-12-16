# LumoAuth Symfony Starter

A minimal Symfony 7 API that verifies LumoAuth access tokens on a stateless firewall and checks permissions in a controller.

## Requirements

- PHP 8.2 or later
- Composer

## Setup

Copy `.env.example` to `.env` and fill in your organization slug and API key. Then install dependencies and start the built-in PHP server:

```bash
cp .env.example .env
composer install
php -S localhost:8000 -t public
```

Or run from the root of the examples repository:

```bash
cd starters/symfony && cp .env.example .env && composer install && php -S localhost:8000 -t public
```

## Environment variables

| Variable | Description |
|---|---|
| `LUMOAUTH_URL` | Base URL of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization slug, for example `acme-corp`. |
| `LUMOAUTH_API_KEY` | An API key for your organization (`lmk_...`) with the `authz:check` scope for permission checks. |
| `LUMOAUTH_AUDIENCE` | Optional. The resource identifier of your API, for example `https://api.example.com`. When set, the handler verifies access tokens locally instead of calling userinfo on each request. |
| `APP_SECRET` | Optional in development. The secret for Symfony. Set a random value in production. |

## Routes

- `GET /public`: open route that requires no token.
- `GET /me`: requires a valid bearer token and returns the caller's `sub` claim. Requests without a token receive `401` with `WWW-Authenticate: Bearer realm="api"`.
- `PUT /documents/{id}`: requires a valid bearer token and calls `$lumo->permissions->check('documents.edit', userId: $user->getUserIdentifier())`. Callers without the `documents.edit` permission receive `403`.

## Try it with curl

The protected routes need an access token and the permission `documents.edit`. Set both up in the portal:

1. Open **Access control**, **Roles & permissions**, **Permissions**. Create a custom permission with the resource `documents` and the action `edit`.
2. Create a role that holds this permission.
3. Open **Identity**, **Users**, and create a user with this role. Create a second user without it.
4. Open **Applications**, **Test login**, click **Start test login** and sign in as one of the users. Copy `access_token` from the answer.

```bash
# Public route (200)
curl http://localhost:8000/public

# Protected route without a token (401)
curl -i http://localhost:8000/me

# Protected route with a LumoAuth access token (200)
curl -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:8000/me

# Permission check (200 when the user holds documents.edit, else 403)
curl -X PUT -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:8000/documents/doc-1
```

## Limits

- Without `LUMOAUTH_AUDIENCE`, the API accepts every valid token of your organization, also one that names another API. Set it in production, and request tokens with that address as `resource`.
- With `LUMOAUTH_AUDIENCE`, a token from **Test login** gets `401`, because it names no API.

## Adding the bundle to an existing Symfony app

Install the bundle:

```bash
composer require lumoauth/symfony-bundle
```

Then register `LumoAuth\Symfony\LumoAuthBundle::class => ['all' => true]` in `config/bundles.php`, add `config/packages/lumoauth.yaml`, and add `LumoAuthAccessTokenHandler` to your firewall in `config/packages/security.yaml`.

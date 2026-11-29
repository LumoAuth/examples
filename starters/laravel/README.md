# LumoAuth Laravel Starter

A minimal Laravel 12 API that accepts LumoAuth tokens and checks a permission in route middleware and through the `LumoAuth` facade.

## Setup

Requires PHP 8.2 or later and Composer.

Copy `.env.example` to `.env`, fill in your values, then install dependencies and start the server:

```bash
cp .env.example .env
composer install
php artisan serve --port=3001
```

Or run it from the root of the examples repository:

```bash
cd starters/laravel && cp .env.example .env && composer install && php artisan serve --port=3001
```

To add LumoAuth to an existing Laravel 11 or 12 project instead:

```bash
composer require lumoauth/laravel
php artisan vendor:publish --tag=lumoauth-config
```

## Environment variables

| Variable | Description |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization slug, for example `acme-corp`. |
| `LUMOAUTH_API_KEY` | An API key of your organization (`lmk_…`) with the `authz:check` scope for permission checks. |
| `LUMOAUTH_AUDIENCE` | Optional. The identifier of your API, such as `https://api.example.com`. When set, `lumoauth.auth` verifies signed access tokens and DPoP proofs locally instead of calling userinfo. |

## Routes

- `GET /public`: returns `200` without an access token.
- `GET /me`: protected by `lumoauth.auth`; returns the caller's LumoAuth subject (`sub`) or `401` with a `WWW-Authenticate` header.
- `GET /documents/{id}`: protected by `lumoauth.auth`; checks `documents.edit` through the `LumoAuth` facade (`LumoAuth::getFacadeRoot()->permissions->check(...)`).
- `PUT /documents/{id}`: protected by `lumoauth.auth` and `lumoauth.permission:documents.edit`; returns `403` when the caller lacks the permission.

## Try it

Call the public route without a token, then call the protected routes with a bearer access token from your organization:

```bash
curl -i http://localhost:3001/public
curl -i http://localhost:3001/me
curl -i -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3001/me
curl -i -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3001/documents/doc-1
curl -i -X PUT -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3001/documents/doc-1
```

<?php

return [
    // LumoAuth instance URL (US: https://app.lumoauth.dev, EU: https://eu.app.lumoauth.dev).
    'url' => env('LUMOAUTH_URL', 'https://app.lumoauth.dev'),
    // Organization slug for org-scoped calls. Not needed with a custom domain.
    'org_id' => env('LUMOAUTH_ORG_ID'),
    // The custom domain of your organization, such as auth.acme.com. When it is set, every
    // request goes to that domain, no path carries /orgs/{orgId}, and 'url' is not used.
    'custom_domain' => env('LUMOAUTH_CUSTOM_DOMAIN'),
    // Organization API key, sent as X-API-Key. The lumoauth.permission middleware
    // asks about other users, so this key needs the authz:check scope.
    'api_key' => env('LUMOAUTH_API_KEY'),
    // The identifier of your API: the `resource` that clients ask access tokens for, such as
    // https://api.example.com. When it is set, the lumoauth.auth middleware and the lumoauth
    // guard verify access tokens locally (signature against the organization's keys, kept in
    // Laravel's cache; at+jwt; issuer; expiry; the DPoP proof of a bound token) and accept only
    // those whose `aud` names it. Without it LumoAuth's userinfo endpoint checks every token,
    // and it also accepts tokens that were issued for another API.
    'audience' => env('LUMOAUTH_AUDIENCE'),
    // User model attribute that holds the user's LumoAuth user ID (the `sub` of
    // their LumoAuth tokens). The lumoauth.permission middleware checks that ID.
    'user_subject_attribute' => env('LUMOAUTH_USER_SUBJECT_ATTRIBUTE', 'lumoauth_sub'),
    // Client ID and client secret of a confidential application whose allowed scopes
    // include poppy:verify. The lumoauth.poppy middleware authenticates with them.
    'client_id' => env('LUMOAUTH_CLIENT_ID'),
    'client_secret' => env('LUMOAUTH_CLIENT_SECRET'),
    'poppy' => [
        // The address that personal agents call, such as https://shop.example.com. The
        // lumoauth.poppy middleware builds the request URL from it, never from the Host header.
        'public_origin' => env('LUMOAUTH_POPPY_PUBLIC_ORIGIN'),
    ],
];

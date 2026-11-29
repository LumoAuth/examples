<?php

// Sets lumoauth as the default authentication guard for the API.
// lumoauth/laravel registers the lumoauth driver (local JWT and DPoP
// verification when LUMOAUTH_AUDIENCE is set, or userinfo otherwise).
return [
    'defaults' => [
        'guard' => env('AUTH_GUARD', 'lumoauth'),
        'passwords' => env('AUTH_PASSWORD_BROKER', 'users'),
    ],
    'guards' => [
        'lumoauth' => [
            'driver' => 'lumoauth',
        ],
    ],
];

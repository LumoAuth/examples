<?php
// A Laravel API that personal agents call. LumoAuth verifies the
// Poppy-Session header of each request before the route runs.
//
//   cd personal-agents/verify-a-session/php/laravel && composer install && php artisan serve --port=3000
//
// The package reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, LUMOAUTH_CLIENT_ID and
// LUMOAUTH_CLIENT_SECRET. config/lumoauth.php reads PUBLIC_ORIGIN.

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use LumoAuth\Laravel\Http\Middleware\RequirePoppySession;

// GET /api/orders. The parameter of the middleware is the scope that the
// route needs. A refused request never gets here: the agent receives the
// response that LumoAuth worded, unchanged.
Route::get('/orders', function (Request $request) {
    $who = RequirePoppySession::verification($request);

    return [
        'agent' => $who->clientId,
        'user' => $who->userId,
        'session' => $who->session->id,
        'account' => $who->account->sub,
        'orders' => [],
    ];
})->middleware('lumoauth.poppy:orders:read');

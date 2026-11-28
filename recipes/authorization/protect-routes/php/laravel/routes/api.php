<?php
// An API in Laravel with three routes: one for everybody, one for a valid
// access token, and one that needs the permission documents.edit.
//
//   cd authorization/protect-routes/php/laravel && composer install && php artisan serve --port=3001
//
// The package lumoauth/laravel reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and
// LUMOAUTH_API_KEY. The API key asks LumoAuth about the person that the token
// names.

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

Route::get('/public', fn () => ['message' => 'Hello, everybody.']);

// The guard lumoauth answers 401 for a missing or refused token. It is
// defined in app/Providers/AppServiceProvider.php.
Route::middleware('auth:lumoauth')->group(function () {
    Route::get('/me', fn (Request $request) => ['sub' => $request->user()->lumoauth_sub]);

    // The middleware of the package answers 403 when the person does not
    // hold the permission. The check runs before the handler.
    Route::put('/documents/{id}', fn (string $id) => ['document' => $id, 'saved' => true])
        ->middleware('lumoauth.permission:documents.edit');
});

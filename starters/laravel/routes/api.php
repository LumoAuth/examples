<?php

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use LumoAuth\Laravel\Facades\LumoAuth;

// Public route: answers 200 without an access token.
Route::get('/public', fn () => ['message' => 'Hello, everybody.']);

// Protected routes: lumoauth.auth checks the bearer (or DPoP) token and sets
// $request->user() to a LumoAuthUser whose lumoauth_sub is the token's sub.
Route::middleware('lumoauth.auth')->group(function () {
    Route::get('/me', fn (Request $request) => [
        'sub' => $request->user()->sub(),
    ]);

    // Calls the LumoAuth facade directly to check a permission in code.
    // The SDK exposes namespaces as properties, so getFacadeRoot() reaches them.
    Route::get('/documents/{id}', function (Request $request, string $id) {
        $canEdit = LumoAuth::getFacadeRoot()->permissions->check(
            'documents.edit',
            userId: $request->user()->sub(),
        );

        return [
            'document' => $id,
            'can_edit' => $canEdit,
        ];
    });

    // Declarative permission check: answers 403 before the handler runs when
    // the signed-in user does not hold documents.edit.
    Route::put('/documents/{id}', fn (string $id) => [
        'document' => $id,
        'saved' => true,
    ])->middleware('lumoauth.permission:documents.edit');
});

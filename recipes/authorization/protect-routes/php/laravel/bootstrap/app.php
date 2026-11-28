<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    // The routes of routes/api.php, without the prefix /api.
    ->withRouting(api: __DIR__.'/../routes/api.php', apiPrefix: '')
    ->withMiddleware(function (Middleware $middleware): void {
        // An API has no sign-in page to send a guest to.
        $middleware->redirectGuestsTo(fn () => null);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        // An API answers in JSON: a 401 is never a redirect to a sign-in page.
        $exceptions->shouldRenderJsonWhen(fn () => true);
    })->create();

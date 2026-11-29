<?php

namespace App\Providers;

use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // Composer package discovery registers LumoAuthServiceProvider, which
        // binds LumoAuth\LumoAuth, the LumoAuth facade, the lumoauth guard, and
        // the lumoauth.auth and lumoauth.permission route middlewares.
    }

    public function boot(): void
    {
        // To resolve a user's LumoAuth subject from a custom model relation
        // instead of the lumoauth_sub attribute, configure a resolver here:
        //
        // \LumoAuth\Laravel\Http\Middleware\RequirePermission::resolveSubjectUsing(
        //     fn ($user) => $user->lumoauth_sub,
        // );
    }
}

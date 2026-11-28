<?php

namespace App\Providers;

use Illuminate\Auth\GenericUser;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\ServiceProvider;
use LumoAuth\Error\LumoAuthAuthenticationError;
use LumoAuth\LumoAuth;

class AppServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        // The guard asks LumoAuth who the bearer token belongs to. A missing
        // or refused token gives no user, and auth:lumoauth answers 401.
        Auth::viaRequest('lumoauth', function (Request $request) {
            $token = $request->bearerToken();
            if ($token === null) {
                return null;
            }
            try {
                $claims = $this->app->make(LumoAuth::class)->auth->userinfo($token);
            } catch (LumoAuthAuthenticationError) {
                return null;
            }

            // lumoauth.permission checks the LumoAuth user ID in lumoauth_sub.
            return new GenericUser(['id' => $claims['sub'], 'lumoauth_sub' => $claims['sub']]);
        });
    }
}

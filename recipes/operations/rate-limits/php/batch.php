<?php
// Run a batch of permission checks, and wait each time that LumoAuth answers
// 429 Too Many Requests.
//
//   php operations/rate-limits/php/batch.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\Error\LumoAuthRateLimitError;
use LumoAuth\LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
$lumo = new LumoAuth();

$calls = (int) (getenv('CALLS') ?: 20);
$maxAttempts = 5;

$answered = 0;
$waits = 0;
for ($call = 1; $call <= $calls; $call++) {
    for ($attempt = 1; $attempt <= $maxAttempts; $attempt++) {
        try {
            // users.view is a built-in permission, so the batch needs no role.
            $lumo->permissions->check('users.view', userId: getenv('USER_ID'));
            $answered++;
            break;
        } catch (LumoAuthRateLimitError $error) {
            // Any other error is not a reason to wait, so only this one is caught.
            if ($attempt === $maxAttempts) {
                printf("call %d: still 429 after %d attempts\n", $call, $maxAttempts);
                break;
            }
            // retryAfter is the number of seconds that LumoAuth asks you to wait.
            // Without it, wait 1, 2, 4, 8 seconds. The random part stops many
            // clients from trying again at the same moment.
            $hint = $error->retryAfter;
            $wait = ($hint ?? 2 ** ($attempt - 1)) + mt_rand(0, 500) / 1000;
            $waits++;
            $told = $hint === null ? 'no Retry-After' : sprintf('Retry-After %g s', $hint);
            printf("call %d: 429, %s, waiting %.1f s\n", $call, $told, $wait);
            usleep((int) ($wait * 1_000_000));
        }
    }
}

printf("%d of %d calls answered, %d waits\n", $answered, $calls, $waits);
exit($answered < $calls ? 1 : 0);

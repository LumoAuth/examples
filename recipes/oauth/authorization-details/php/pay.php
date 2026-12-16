<?php
// Ask a person to approve one payment, not payments in general. The access
// token then carries that payment, and the payments API reads it.
//
//   php oauth/authorization-details/php/pay.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\Error\LumoAuthApiError;
use LumoAuth\LumoAuth;
use LumoAuth\OAuth\AuthorizationDetails;
use LumoAuth\Verify\AccessTokenVerifier;

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
$lumo = new LumoAuth();
$clientId = getenv('CLIENT_ID');
$clientSecret = getenv('CLIENT_SECRET');
$redirectUri = getenv('REDIRECT_URI') ?: 'http://localhost:3000/callback';

$payment = ['type' => 'payment_initiation', 'actions' => ['initiate', 'status'], 'identifier' => 'INV-2048'];

$codeVerifier = bin2hex(random_bytes(32));
$codeChallenge = rtrim(strtr(base64_encode(hash('sha256', $codeVerifier, true)), '+/', '-_'), '=');
$state = bin2hex(random_bytes(16));

$text = static fn (array $details): string => implode('; ', array_map(
    static fn (array $d): string => sprintf('%s %s on %s', $d['type'], implode(', ', $d['actions']), $d['identifier']),
    $details,
)) ?: 'nothing';

$authorizeUrl = static fn (array $details): string => $lumo->auth->authorizationUrl(
    $clientId,
    $redirectUri,
    'openid',
    $state,
    codeChallenge: $codeChallenge,
    authorizationDetails: $details,
);

// The payments API. It verifies the token, then looks for a detail that
// covers exactly this action on exactly this invoice.
$verifier = AccessTokenVerifier::forClient($lumo, $clientId);
$paymentsApi = static function (string $token, string $action, string $invoice) use ($verifier): void {
    $allowed = false;
    foreach ($verifier->verify($token)->authorizationDetails() as $detail) {
        $allowed = $allowed || ($detail['type'] === 'payment_initiation'
            && in_array($action, $detail['actions'] ?? [], true)
            && ($detail['identifier'] ?? null) === $invoice);
    }
    printf("payments API: %s %s -> %s\n", $action, $invoice, $allowed ? 'allowed' : 'refused');
};

// 1. The type does not list the action "refund". LumoAuth refuses the request
//    before anybody signs in, and sends the error to the redirect address.
$early = (new GuzzleHttp\Client())->get($authorizeUrl([['actions' => ['refund']] + $payment]), ['allow_redirects' => false]);
parse_str((string) parse_url($early->getHeaderLine('Location'), PHP_URL_QUERY), $refusal);
printf("asking for a refund: %s\n", $refusal['error']);

// 2. The person signs in and approves this one payment. In a web application,
//    your framework answers the redirect address. Here one socket does.
$socket = stream_socket_server('tcp://localhost:' . parse_url($redirectUri, PHP_URL_PORT));
printf("Open this address in a browser, sign in and approve:\n%s\n\n", $authorizeUrl([$payment]));
$browser = stream_socket_accept($socket, -1);
[, $target] = explode(' ', (string) fgets($browser));
fwrite($browser, "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nDone. You can close this tab.");
fclose($browser);
fclose($socket);
parse_str((string) parse_url($target, PHP_URL_QUERY), $callback);
if (!hash_equals($state, $callback['state'] ?? '') || !isset($callback['code'])) {
    exit('No code: ' . ($callback['error'] ?? 'the state does not match') . "\n");
}

$tokens = $lumo->auth->exchangeCode($callback['code'], $redirectUri, $clientId, $clientSecret, $codeVerifier);
printf("approved: %s\n", $text(AuthorizationDetails::of($tokens)));

// 3. The payments API reads the details from the access token.
$paymentsApi($tokens['access_token'], 'initiate', 'INV-2048');
$paymentsApi($tokens['access_token'], 'initiate', 'INV-9999');

// 4. A token request may ask for less. This token can only read the status.
$less = [['actions' => ['status']] + $payment];
$narrowed = $lumo->auth->refreshToken($tokens['refresh_token'], $clientId, $clientSecret, authorizationDetails: $less);
printf("a token for less: %s\n", $text(AuthorizationDetails::of($narrowed)));
$paymentsApi($narrowed['access_token'], 'initiate', 'INV-2048');

// 5. It can never ask for more than the person approved.
try {
    $more = [['identifier' => 'INV-9999'] + $payment];
    $lumo->auth->refreshToken($narrowed['refresh_token'], $clientId, $clientSecret, authorizationDetails: $more);
    echo "a token for another invoice: issued\n";
} catch (LumoAuthApiError $error) {
    printf("a token for another invoice: %s\n", $error->errorCode);
}

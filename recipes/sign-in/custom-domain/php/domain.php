<?php
// Point the SDK at the custom domain of your organization, and compare its
// addresses with the discovery document that LumoAuth serves there.
//
//   php sign-in/custom-domain/php/domain.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\LumoAuth;

// One option. With a custom domain, no address carries /orgs/<organization>,
// and the base URL and the organization are not used. Without one, the SDK
// uses the platform address. (The SDK also reads LUMOAUTH_CUSTOM_DOMAIN by itself.)
$lumo = new LumoAuth(customDomain: getenv('LUMOAUTH_CUSTOM_DOMAIN') ?: null);

$issuer = $lumo->issuer();
$url = $lumo->auth->authorizationUrl(getenv('LUMOAUTH_CLIENT_ID'), 'http://localhost:3000/auth/callback');
$signIn = explode('?', $url)[0];
echo "Issuer: $issuer\n";
echo "Sign-in address: $signIn\n";

// The issuer names the place of the discovery document, on both kinds of address.
$discovery = "$issuer/.well-known/openid-configuration";
$metadata = json_decode(file_get_contents($discovery), true);
echo "Discovery document: $discovery\n";
echo 'Same issuer in the discovery document: ' . ($metadata['issuer'] === $issuer ? 'yes' : 'no') . "\n";
echo 'Same sign-in address in the discovery document: ' . ($metadata['authorization_endpoint'] === $signIn ? 'yes' : 'no') . "\n";

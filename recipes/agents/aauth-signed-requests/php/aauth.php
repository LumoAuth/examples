<?php
// An agent gets an AAuth token for one API and signs a request with its own
// key. The API, which AAuth calls the resource, verifies the token and the
// signature. One program plays both parts, so that you can read the whole
// exchange in one file.
//
//   php agents/aauth-signed-requests/php/aauth.php
require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\AAuth\AAuthClient;
use LumoAuth\AAuth\Signer;
use LumoAuth\LumoAuth;

const KEY_ID = 'key-1';
$agentId = getenv('AAUTH_AGENT') ?: 'https://supplier-lookup.example.com';
$resourceId = getenv('AAUTH_RESOURCE') ?: 'https://suppliers.example.com';

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
$lumo = new LumoAuth();
$agent = new AAuthClient(getenv('LUMOAUTH_AGENT_PRIVATE_KEY'), $lumo->http());
$issuer = $agent->issuer();

function json(array $value): string
{
    return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
}

function decode64(string $text): string
{
    return base64_decode(strtr($text, '-_', '+/'));
}

// The RFC 7638 thumbprint of an Ed25519 key: its members in this order, without spaces.
function thumbprint(array $jwk): string
{
    return Signer::base64url(hash('sha256', json(['crv' => $jwk['crv'], 'kty' => $jwk['kty'], 'x' => $jwk['x']]), true));
}

// ----- The agent -----

// 1. The agent token says which key signs the requests of the agent. The
//    agent signs this JWT itself, with a key of its registered key set.
function agentToken(string $agentId, string $issuer, array $jwk): string
{
    $now = time();
    $header = ['typ' => 'agent+jwt', 'alg' => 'EdDSA', 'kid' => KEY_ID];
    $claims = [
        'iss' => $agentId,
        'sub' => "$agentId/session/main",
        'aud' => $issuer,
        'iat' => $now,
        'exp' => $now + 300,
        'jti' => bin2hex(random_bytes(16)),
        'cnf' => ['jwk' => $jwk],
    ];
    $input = Signer::base64url(json($header)) . '.' . Signer::base64url(json($claims));
    // The SDK signs requests, not JWTs, so ext-sodium signs the token. The
    // last 32 bytes of the PKCS#8 key are the Ed25519 seed.
    $seed = substr(decode64(preg_replace('/-----[^-]+-----|\s+/', '', getenv('LUMOAUTH_AGENT_PRIVATE_KEY'))), -32);
    $secret = sodium_crypto_sign_secretkey(sodium_crypto_sign_seed_keypair($seed));

    return $input . '.' . Signer::base64url(sodium_crypto_sign_detached($input, $secret));
}

// ----- The resource -----

// The resource signs its requests to LumoAuth with its own key.
function resourcePost(string $url, array $data): array
{
    global $lumo;
    $body = json($data);
    $headers = (new Signer(getenv('RESOURCE_PRIVATE_KEY')))->sign('POST', $url, $body);

    return $lumo->http()->request('POST', $url, headers: $headers, auth: false, rawBody: $body);
}

// 2. The resource asks LumoAuth for a resource token. The token names the
//    agent, the key of the agent and the scope that the resource allows.
function resourceToken(string $agentIdentifier, string $agentKeyThumbprint): string
{
    global $issuer, $resourceId;
    $answer = resourcePost("$issuer/aauth/resource/token", [
        'resource' => $resourceId,
        'agent' => $agentIdentifier,
        'agent_jkt' => $agentKeyThumbprint,
        'scope' => 'suppliers:read',
    ]);

    return $answer['resource_token'];
}

// 5. The resource verifies a request. It checks the auth token, the digest
//    of the body, and that the key of the token signed this request.
function verifyRequest(string $method, string $url, array $headers, string $body): string
{
    global $issuer, $resourceId;
    // LumoAuth checks the token: its signature, issuer, audience, expiry,
    // and whether it was revoked. The PHP SDK has no local verifier.
    // The body names the resource, because LumoAuth finds its key by that name.
    $token = substr($headers['Authorization'], strlen('Bearer '));
    $answer = resourcePost("$issuer/aauth/auth/token/verify", ['resource' => $resourceId, 'auth_token' => $token]);
    if (!($answer['active'] ?? false)) {
        return 'refused: ' . ($answer['error'] ?? 'the token is not valid');
    }

    if ($headers['Content-Digest'] !== Signer::contentDigest($body)) {
        return 'refused: the body does not match its digest';
    }

    // The signature must cover the parts that matter, and it must be recent.
    if (!preg_match('/^sig1=\(([^)]*)\);created=(\d+);nonce="([^"]+)"$/', $headers['Signature-Input'], $input)) {
        return 'refused: the signature input has an unknown form';
    }
    [, $listed, $created, $nonce] = $input;
    $components = explode(' ', str_replace('"', '', $listed));
    foreach (['@method', '@authority', '@path', 'content-digest', 'authorization'] as $name) {
        if (!in_array($name, $components, true)) {
            return "refused: the signature does not cover $name";
        }
    }
    if (abs(time() - (int) $created) > 60) {
        return 'refused: the signature is too old';
    }

    // The token carries the key of the agent, and LumoAuth named its thumbprint.
    $jwk = json_decode(decode64(explode('.', $token)[1]), true)['cnf']['jwk'];
    if (thumbprint($jwk) !== $answer['cnf_jkt']) {
        return 'refused: the key in the token does not match';
    }

    // Rebuild the text that the agent signed, from the request as it arrived.
    $parts = parse_url($url);
    $values = [
        '@method' => $method,
        '@authority' => $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : ''),
        '@path' => $parts['path'],
        'signature-key' => $headers['Signature-Key'] ?? '',
        'content-digest' => $headers['Content-Digest'],
        'content-type' => $headers['Content-Type'],
        'authorization' => $headers['Authorization'],
    ];
    $lines = array_map(fn (string $name): string => "\"$name\": {$values[$name]}", $components);
    $lines[] = "\"@signature-params\": ($listed);created=$created;nonce=\"$nonce\"";
    $signature = decode64(substr($headers['Signature'], strlen('sig1=:'), -1));
    if (!sodium_crypto_sign_verify_detached($signature, implode("\n", $lines), decode64($jwk['x']))) {
        return 'refused: the signature does not fit the key of the token';
    }

    return "accepted, agent {$answer['agent']}, scope {$answer['scope']}";
}

// ----- The exchange -----

// 3. The agent sends both tokens to LumoAuth in a signed request, and
//    receives an auth token for this resource. The token carries its key.
//    The scope of the auth token comes from the resource token.
$jwk = $agent->signer()->publicJwk(KEY_ID);
$authorization = $agent->requestAuthorization(
    resourceToken($agentId, thumbprint($jwk)),
    'suppliers:read',
    agentToken: agentToken($agentId, $issuer, $jwk),
);
if (!isset($authorization['auth_token'])) {
    exit("A person must approve first. See \"Before you start\".\n");
}
echo "auth token: {$authorization['token_type']}, valid for {$authorization['expires_in']} seconds\n";

// 4. The agent signs one request: the method, the address, the digest of the
//    body and the Authorization header.
$url = "$resourceId/v1/suppliers/search";
$body = json(['name' => 'Northwind Labs']);
$bearer = "Bearer {$authorization['auth_token']}";
$headers = ['Authorization' => $bearer] + $agent->signer()->sign('POST', $url, $body, authorization: $bearer);
preg_match('/\(([^)]*)\)/', $headers['Signature-Input'], $covered);
echo 'signed: ' . str_replace('"', '', $covered[1]) . "\n";

echo 'request as signed: ' . verifyRequest('POST', $url, $headers, $body) . "\n";

// 6. Somebody changes the body on the way. The signature still covers the
//    old digest, so the resource refuses the request.
$changed = str_replace('Northwind Labs', 'Northwind Labz', $body);
echo 'request after a change: ' . verifyRequest('POST', $url, $headers, $changed) . "\n";

<?php
// List users page by page with the transport of the SDK, which sends your
// credentials. The SDK has no method of its own for this list.
//
//   php operations/any-endpoint/php/list-users.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
$lumo = new LumoAuth();

// http() sends a request to any endpoint, with the API key, and turns an
// error status into the typed errors of the SDK. orgPath() adds the
// /orgs/{orgId}/api/v1 part of the path.
$http = $lumo->http();
$search = getenv('SEARCH') ?: '@contractors.example.com';

$total = 0;
for ($page = 1; ; $page++) {
    // The answer is the decoded JSON, as an array.
    $answer = $http->request('GET', $http->orgPath('/admin/users'), query: [
        'search' => $search,
        'sortBy' => 'email',
        'sortDir' => 'ASC',
        'page' => $page,
        'limit' => 2,
    ]);
    printf("page %d of %d\n", $page, $answer['pagination']['totalPages']);
    foreach ($answer['data'] as $user) {
        printf("  %s (%s)\n", $user['email'], $user['name']);
    }
    $total += count($answer['data']);
    if (!$answer['pagination']['hasNextPage']) {
        break;
    }
}

printf("%d users\n", $total);

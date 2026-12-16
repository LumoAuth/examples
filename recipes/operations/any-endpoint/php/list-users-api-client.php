<?php
// List users page by page with the generated client, which the SDK sets up
// with your credentials. The hand-written SDK has no call for this list.
//
//   php operations/any-endpoint/php/list-users-api-client.php
//
// api() needs the package lumoauth/api-client next to lumoauth/lumoauth.

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\ApiClient\Api\AdminUsersApi;
use LumoAuth\LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
$lumo = new LumoAuth();

// One class for each group of endpoints. $lumo->api() is the configuration of
// the generated client, with the base URL and the API key already set.
$users = new AdminUsersApi(config: $lumo->api());
$search = getenv('SEARCH') ?: '@contractors.example.com';

$total = 0;
for ($page = 1; ; $page++) {
    // The answer is a ListUsersResponse object, with a getter for each field.
    $answer = $users->listUsers(
        getenv('LUMOAUTH_ORG_ID'),
        page: $page,
        limit: 2,
        search: $search,
        sortBy: 'email',
        sortDir: 'ASC',
    );
    printf("page %d of %d\n", $page, $answer->getPagination()->getTotalPages());
    foreach ($answer->getData() as $user) {
        printf("  %s (%s)\n", $user->getEmail(), $user->getName());
    }
    $total += count($answer->getData());
    if (!$answer->getPagination()->getHasNextPage()) {
        break;
    }
}

printf("%d users\n", $total);

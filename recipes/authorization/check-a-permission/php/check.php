<?php
// Ask LumoAuth whether a person holds a permission.
//
//   php authorization/check-a-permission/php/check.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
$lumo = new LumoAuth();

$permission = getenv('PERMISSION') ?: 'documents.edit';

foreach (['editor' => getenv('EDITOR_USER_ID'), 'reader' => getenv('READER_USER_ID')] as $who => $userId) {
    // The key asks about another person, so it names that person as the subject.
    $allowed = $lumo->permissions->check($permission, userId: $userId);
    printf("%s: %s -> %s\n", $who, $permission, $allowed ? 'allowed' : 'denied');
}

<?php
// Ask LumoAuth who is related to a document, and list everyone who can view it.
//
//   php authorization/share-with-relationships/php/share.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
$lumo = new LumoAuth();

$document = 'document:q4-report';

foreach ([
    ['user:maya', 'editor'],  // Maya is the owner. An owner is also an editor.
    ['user:noah', 'viewer'],  // Noah is an editor. An editor is also a viewer.
    ['user:noah', 'owner'],
    ['user:priya', 'viewer'], // Priya is a viewer of the folder of the document.
    ['user:priya', 'editor'],
] as [$subject, $relation]) {
    $allowed = $lumo->zanzibar->check($document, $relation, $subject);
    printf("%s %s of %s -> %s\n", $subject, $relation, $document, $allowed ? 'allowed' : 'denied');
}

// The answer of expand is a tree. Its leaves hold the subjects.
function subjects(array $node): array
{
    $found = $node['subjects'] ?? [];
    foreach ($node['children'] ?? [] as $child) {
        $found = array_merge($found, subjects($child));
    }
    return $found;
}

$tree = $lumo->zanzibar->expand($document, 'viewer');
printf("can view %s: %s\n", $document, implode(', ', array_unique(subjects($tree))));

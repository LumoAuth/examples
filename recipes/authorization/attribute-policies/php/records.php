<?php
// Set attributes on a person and on three records, then ask LumoAuth which
// records the person may read.
//
//   php authorization/attribute-policies/php/records.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\LumoAuth;

// These calls take the access token of a signed-in person, not an API key.
$lumo = new LumoAuth(tokenProvider: fn () => getenv('USER_ACCESS_TOKEN'));

$department = getenv('DEPARTMENT') ?: 'cardiology';

// The policies read stored values. An administrator sets them.
$me = $lumo->abac->myAttributes();
$lumo->abac->setUserAttribute($me['user_id'], 'department', $department);
$lumo->abac->setResourceAttribute('record', 'rec-1001', 'record_department', 'cardiology');
$lumo->abac->setResourceAttribute('record', 'rec-2001', 'record_department', 'oncology');
$lumo->abac->setResourceAttribute('record', 'rec-1002', 'record_department', 'cardiology');
$lumo->abac->setResourceAttribute('record', 'rec-1002', 'legal_hold', true);
printf("department of the caller: %s\n", $department);

$records = ['rec-1001', 'rec-2001', 'rec-1002'];

// The request names the resource and the action. The answer is about the caller.
foreach ($records as $resourceId) {
    $decision = $lumo->abac->check('record', 'read', $resourceId);
    printf("read %s -> %s (%s)\n", $resourceId, $decision['allowed'] ? 'allowed' : 'denied', $decision['reason']);
}

// One request for the three records.
$bulk = $lumo->abac->checkBulk(array_map(
    fn ($resourceId) => ['resourceType' => 'record', 'resourceId' => $resourceId, 'action' => 'read'],
    $records,
));
$answers = array_map(fn ($r) => $r['resourceId'] . ' ' . ($r['allowed'] ? 'allowed' : 'denied'), $bulk['results']);
printf("bulk: %s\n", implode(', ', $answers));

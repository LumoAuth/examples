<?php
// An agent exchanges the token of a person for a token in which it acts for
// that person.
//
//   php delegation/act-for-a-user/php/act.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\LumoAuth;
use LumoAuth\Resource\Delegation;

$calendarApi = getenv('CALENDAR_API_URL') ?: 'https://calendar.example.com';

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID. The agent signs in with its ID and its secret.
$lumo = new LumoAuth();
$agentToken = $lumo->auth->clientCredentials(getenv('AGENT_CLIENT_ID'), getenv('AGENT_CLIENT_SECRET'))['access_token'];

// The token that your app received when the person signed in and allowed calendar:read.
$userToken = getenv('USER_ACCESS_TOKEN');

// The person is the subject, the agent is the actor. The scope can only
// shrink, and the resource names the API that will receive the token.
$token = $lumo->delegation->exchange($userToken, $agentToken, ['calendar:read'], $calendarApi)['access_token'];

// What the calendar API reads after it has verified the token.
printf("subject: %s (the person)\n", Delegation::subject($token));
printf("actor: %s (the agent)\n", Delegation::parseActorChain($token)[0]);

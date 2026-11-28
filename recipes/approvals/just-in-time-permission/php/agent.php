<?php
// An agent asks a person for a permission that it lacks, for one task.
//
//   php approvals/just-in-time-permission/php/agent.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\LumoAuth;

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID. The agent signs in with its ID and its secret.
$tokens = (new LumoAuth())->auth->clientCredentials(getenv('AGENT_CLIENT_ID'), getenv('AGENT_CLIENT_SECRET'));
$agent = new LumoAuth(tokenProvider: fn () => $tokens['access_token']);

// A task is the frame of the permission: the token works for this task only.
$task = $agent->jit->createTask(name: 'Pay invoice INV-7741', taskType: 'finance');
printf("task: %s\n", $task['task_id']);

// The agent may read invoices. Approval is outside its capabilities, so a
// person decides. The loop waits for the decision, for 5 minutes at most.
echo "request: waiting for a person\n";
$request = $agent->jit->request(
    $task['task_id'],
    ['type' => 'invoices', 'actions' => ['approve'], 'identifier' => 'INV-7741'],
    justification: 'The vendor Northwind Labs asked for payment of INV-7741.',
);
$deadline = time() + 300;
while ($request['status'] === 'pending' && time() < $deadline) {
    sleep(5);
    $request = $agent->jit->status($request['request_id']);
}
printf("request: %s\n", $request['status']);

if ($request['status'] === 'approved') {
    // The token carries exactly the approved detail. Send it to the API that approves invoices.
    $token = $agent->jit->token($request['request_id']);
    printf("token: %s… valid for %d seconds\n", substr($token['access_token'], 0, 12), $token['expires_in']);
}

// The end of the task ends the permission: LumoAuth revokes the token.
$agent->jit->completeTask($task['task_id']);
echo "task: completed\n";

<?php
// Before a wire transfer, the agent asks a person on their phone and waits.
//
//   php approvals/push-approval/php/agent.php

require __DIR__ . '/../../../php/vendor/autoload.php';

use LumoAuth\Error\LumoAuthApprovalNotDeliveredError;
use LumoAuth\LumoAuth;

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID. The agent signs in with its ID and its secret.
$tokens = (new LumoAuth())->auth->clientCredentials(getenv('AGENT_CLIENT_ID'), getenv('AGENT_CLIENT_SECRET'));
$agent = new LumoAuth(tokenProvider: fn () => $tokens['access_token']);
$approver = getenv('APPROVER_EMAIL');

printf("asking %s on the phone\n", $approver);
try {
    // The call waits until the person answers, for 90 seconds at most.
    $approval = $agent->approvals->require(
        taskId: 'wire-INV-7741',
        reason: 'Wire 4,500 USD to Northwind Labs for INV-7741',
        onBehalfOf: $approver,
        impact: 'high',
        // The phone shows each entry as a row.
        meta: ['amount' => '4,500 USD', 'vendor' => 'Northwind Labs', 'invoice' => 'INV-7741'],
    );
    // "pending" after the wait means that nobody answered in time.
    $status = $approval->status;
} catch (LumoAuthApprovalNotDeliveredError $error) {
    // The person has no phone with the LumoAuth app. Nothing waits for an answer.
    $status = sprintf('not delivered (%s)', $error->reason);
}
printf("approval: %s\n", $status);

// Only "approved" lets the agent act. Every other answer stops it.
echo $status === 'approved' ? "wire: sent\n" : "wire: not sent\n";

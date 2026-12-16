import { NextResponse } from 'next/server';
import { LumoAuthApprovalNotDeliveredError } from '@lumoauth/client';
import { verifyBearerRequest } from '@lumoauth/nextjs/server';
import { lumo, lumoError } from '@/lib/lumo';

/**
 * Push-approval-for-agent-actions demo.
 *
 * The agent wants to do something irreversible (wire transfer). It calls
 * `agent.requireApproval()` which:
 *   1. sends a push to the user's phone with the action description
 *   2. polls until the user taps approve/deny (or the request times out)
 *   3. resolves with the approval status
 *
 * When the user has no enrolled push device, no prompt is sent and it
 * throws LumoAuthApprovalNotDeliveredError instead (never "approved").
 */
export async function POST(req: Request) {
  // Only a person who signed in to this app may start a prompt, and only on
  // their own phone. Never take the approver from the request body: any caller
  // could then send prompts to any person of the organization.
  const person = await verifyBearerRequest(req, {
    resource: process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID!,
  });
  if (person instanceof Response) return person;

  const { action, amount, vendor } = await req.json();

  const description = `Wire $${Number(amount).toLocaleString('en-US')} to vendor ${vendor}`;

  let approval;
  try {
    approval = await lumo.agent.requireApproval({
      taskId: `wire-${action}-${vendor}`,
      reason: description,
      impact: 'high',
      // The user (subject) who must approve: the person who is signed in.
      onBehalfOf: person.token.sub,
      meta: { action, amount, vendor },
    });
  } catch (err) {
    if (err instanceof LumoAuthApprovalNotDeliveredError) {
      // email_fallback_sent: the user was emailed and should enrol a device.
      // no_enrolled_device: no device, and the email could not be sent.
      return NextResponse.json(
        { error: 'approval_not_delivered', reason: err.reason },
        { status: 409 },
      );
    }
    return lumoError(err);
  }

  if (approval.status !== 'approved') {
    return NextResponse.json(
      { error: 'denied', status: approval.status, reason: approval.reason },
      { status: 403 },
    );
  }

  // Do the approved action here, on the server. `approval.token` proves this
  // one approval, so it stays on the server too.
  return NextResponse.json({
    ok: true,
    description,
    approvedBy: approval.approvedBy,
    respondedAt: approval.respondedAt,
  });
}

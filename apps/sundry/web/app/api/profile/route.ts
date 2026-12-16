// Reads the signed-in shopper's OIDC profile, progressive-profiling traits
// (`GET /orgs/{orgId}/api/v1/abac/my-attributes`), and the marketing events that the
// Express Orders API forwarded about this shopper.

import { auth, currentUser } from '@lumoauth/nextjs/server';
import {
  lumoAccountSecurityUrl,
  lumoApiBase,
  lumoPortalUrl,
  ordersApiUrl,
} from '@/lib/lumo';
import { readTokenClaims } from '@/lib/token-claims';

export async function GET() {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const user = await currentUser();

  // Progressive profiling answers are stored as user attributes prefixed with `self_`.
  // Reading `/abac/my-attributes` requires the `abac:read` scope requested at sign-in.
  let attributes: Record<string, unknown> = {};
  let attributesStatus = 0;
  try {
    const attrRes = await fetch(`${lumoApiBase()}/abac/my-attributes`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    attributesStatus = attrRes.status;
    if (attrRes.ok) {
      const payload = (await attrRes.json()) as { attributes?: Record<string, unknown> };
      attributes = payload.attributes ?? {};
    }
  } catch {
    attributesStatus = 502;
  }

  const fullName =
    typeof attributes.self_full_name === 'string' && attributes.self_full_name.trim()
      ? attributes.self_full_name
      : null;
  const phoneNumber =
    typeof attributes.self_phone_number === 'string' && attributes.self_phone_number.trim()
      ? attributes.self_phone_number
      : null;

  let crmEvents: unknown[] = [];
  try {
    const crmRes = await fetch(`${ordersApiUrl()}/crm/events`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store',
    });
    if (crmRes.ok) {
      crmEvents = ((await crmRes.json()) as { crmEvents: unknown[] }).crmEvents;
    }
  } catch {
    // Orders API may be offline; return empty event log cleanly.
  }

  return Response.json({
    user: user
      ? {
          sub: user.sub,
          email: user.email,
          name: user.name,
          emailVerified: user.email_verified,
        }
      : { sub: session.userId, email: null, name: null, emailVerified: false },
    attributes,
    attributesStatus,
    profile: {
      fullName,
      phoneNumber,
      nextStep: !fullName
        ? 'Second sign-in prompts for your full name (`self_full_name`).'
        : !phoneNumber
          ? 'Third sign-in prompts for your phone number (`self_phone_number`).'
          : 'All progressive-profiling steps are complete.',
    },
    links: {
      accountSecurity: lumoAccountSecurityUrl(),
      auditLogs: lumoPortalUrl('audit-logs'),
      adaptiveAuth: lumoPortalUrl('settings/adaptive-auth'),
      captcha: lumoPortalUrl('integrations/captcha'),
      webhooks: lumoPortalUrl('integrations?section=webhooks'),
    },
    crmEvents,
    tokenClaims: readTokenClaims(token),
  });
}

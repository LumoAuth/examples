// BFF proxy for the Privacy Officer console: audit feed, webhook alerts,
// plain-language ABAC policy drafting/applying, and GDPR DSR export/erasure.
import { getCarepointConfig } from '@/lib/config';
import { getActiveAccessToken } from '@/lib/server-session';
import { listWebhookAlerts } from '@/lib/webhook-store';

export async function GET(): Promise<Response> {
  const cfg = getCarepointConfig();
  const { token } = await getActiveAccessToken();
  if (!token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  try {
    const [auditRes, gdprRes] = await Promise.all([
      fetch(`${cfg.recordsApiUrl}/api/privacy/audit`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        cache: 'no-store',
      }),
      fetch(`${cfg.recordsApiUrl}/api/gdpr/requests`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        cache: 'no-store',
      }),
    ]);

    const audit = await auditRes.json().catch(() => ({}));
    const gdpr = await gdprRes.json().catch(() => ({}));

    return Response.json({
      audit,
      gdpr,
      webhookAlerts: listWebhookAlerts(),
      accessToken: token,
      portalBase: `${cfg.baseUrl}/orgs/${cfg.orgId || '<org>'}/portal`,
      accountPrivacyUrl: `${cfg.baseUrl}/account/privacy`,
      apiStatuses: { audit: auditRes.status, gdpr: gdprRes.status },
    });
  } catch (err) {
    return Response.json(
      {
        error: 'records_api_unreachable',
        error_description: err instanceof Error ? err.message : 'Records API unreachable',
      },
      { status: 502 },
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const cfg = getCarepointConfig();
  const { token } = await getActiveAccessToken();
  if (!token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: 'propose_policy' | 'apply_policy' | 'gdpr_export' | 'gdpr_erase';
    prompt?: string;
    policy?: Record<string, unknown>;
    patientId?: string;
    reason?: string;
  };

  let targetPath = '';
  let forwardPayload: Record<string, unknown> = {};

  switch (body.action) {
    case 'propose_policy':
      targetPath = '/api/policies/propose';
      forwardPayload = { prompt: body.prompt || '' };
      break;
    case 'apply_policy':
      targetPath = '/api/policies/apply';
      forwardPayload = { policy: body.policy || {} };
      break;
    case 'gdpr_export':
      if (!body.patientId) {
        return Response.json({ error: 'patientId is required' }, { status: 400 });
      }
      targetPath = `/api/gdpr/patients/${encodeURIComponent(body.patientId)}/export`;
      break;
    case 'gdpr_erase':
      if (!body.patientId) {
        return Response.json({ error: 'patientId is required' }, { status: 400 });
      }
      targetPath = `/api/gdpr/patients/${encodeURIComponent(body.patientId)}/erase`;
      forwardPayload = {
        reason: body.reason || 'Patient Art. 17 erasure request verified by privacy officer',
      };
      break;
    default:
      return Response.json({ error: 'unknown_action' }, { status: 400 });
  }

  const upstream = await fetch(`${cfg.recordsApiUrl}${targetPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(forwardPayload),
    cache: 'no-store',
  });

  const data = await upstream.json().catch(() => ({}));
  return Response.json(
    { ...data, accessToken: token, apiStatus: upstream.status },
    { status: upstream.status },
  );
}

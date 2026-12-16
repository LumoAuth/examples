import { getConfigStatus } from '@/lib/config';
import { lumoAccountSecurityUrl, lumoPortalUrl } from '@/lib/lumo';

export async function GET() {
  const status = getConfigStatus();
  return Response.json({
    ready: status.ready,
    baseUrl: status.baseUrl,
    orgId: status.orgId,
    links: {
      accountSecurity: lumoAccountSecurityUrl(),
      adaptiveAuth: lumoPortalUrl('settings/adaptive-auth'),
      captcha: lumoPortalUrl('integrations/captcha'),
      emailTemplates: lumoPortalUrl('settings/email-templates'),
      social: lumoPortalUrl('integrations?section=social-login'),
      webhooks: lumoPortalUrl('integrations?section=webhooks'),
      auditLogs: lumoPortalUrl('audit-logs'),
    },
  });
}

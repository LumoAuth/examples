import { getConfigStatus } from '@/lib/config';
import { lumoAccountSecurityUrl, lumoPortalUrl } from '@/lib/lumo';

export async function GET() {
  const status = getConfigStatus();
  return Response.json({
    ready: status.ready,
    baseUrl: status.baseUrl,
    orgId: status.orgId,
    captchaProvider: process.env.NEXT_PUBLIC_CAPTCHA_PROVIDER || null,
    captchaSiteKeyConfigured: Boolean(process.env.NEXT_PUBLIC_CAPTCHA_SITE_KEY),
    links: {
      accountSecurity: lumoAccountSecurityUrl(),
      adaptiveAuth: lumoPortalUrl('settings/adaptive-auth'),
      captcha: lumoPortalUrl('integrations/captcha'),
      emailTemplates: lumoPortalUrl('settings/email-templates'),
      social: lumoPortalUrl('integrations/social'),
      webhooks: lumoPortalUrl('integrations/webhooks'),
      auditLogs: lumoPortalUrl('audit-logs'),
    },
  });
}

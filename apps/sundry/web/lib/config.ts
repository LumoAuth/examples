import 'server-only';
import { lumoBaseUrl, lumoOrgId, lumoPortalUrl } from './lumo';

export interface ConfigItem {
  name: string;
  present: boolean;
  required: boolean;
  description: string;
  portalLabel: string;
  portalHref: string;
}

export interface ConfigStatus {
  ready: boolean;
  baseUrl: string;
  orgId: string;
  missingRequired: ConfigItem[];
  checks: ConfigItem[];
}

export function getConfigStatus(): ConfigStatus {
  const baseUrl = lumoBaseUrl();
  const orgId = lumoOrgId();
  const clientId = (
    process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID ||
    process.env.LUMOAUTH_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const sessionSecret = (process.env.LUMOAUTH_SECRET || '').trim();

  const checks: ConfigItem[] = [
    {
      name: 'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
      present: Boolean(orgId),
      required: true,
      description: 'Sandbox organization slug used by the storefront and sign-in routes.',
      portalLabel: 'Organization portal',
      portalHref: lumoPortalUrl(''),
    },
    {
      name: 'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
      present: Boolean(clientId),
      required: true,
      description: 'OAuth client ID of the Sundry Storefront application printed by `npm run seed`.',
      portalLabel: 'Applications',
      portalHref: lumoPortalUrl('applications'),
    },
    {
      name: 'LUMOAUTH_SECRET',
      present: sessionSecret.length >= 32,
      required: true,
      description: 'At least 32 random characters that seal the httpOnly session cookie. `npm run seed` prints a value.',
      portalLabel: 'Sign-in settings',
      portalHref: lumoPortalUrl('settings/authentication'),
    },
    {
      name: 'LUMOAUTH_CLIENT_SECRET',
      present: Boolean(clientSecret),
      required: true,
      description: 'Client secret of the confidential Sundry Storefront application, for the sign-in and for the token check of the Orders API.',
      portalLabel: 'Applications',
      portalHref: lumoPortalUrl('applications'),
    },
  ];

  const missingRequired = checks.filter((item) => item.required && !item.present);
  return {
    ready: missingRequired.length === 0,
    baseUrl,
    orgId,
    missingRequired,
    checks,
  };
}

// Idempotent seed script for Sundry.
//
// Creates and configures every LumoAuth resource that Sundry needs:
//   1. Storefront OAuth application (PKCE + confidential BFF + browser CORS origin)
//   2. Email-first sign-in, magic links, and Sundry storefront branding
//   3. Passkeys, adaptive MFA policy (risk_based + no_mfa_action: email), and
//      two progressive-profiling steps (full_name on 2nd login, phone_number on 3rd)
//   4. Custom ABAC user attribute definitions (`full_name`, `phone_number`)
//   5. Branded magic-link email template (`PUT /admin/email-templates/magic_link`)
//   6. Social sign-in provider (Google, when GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET are set)
//   7. `user.created` and `user.login` webhook (when WEBHOOK_URL is a public HTTPS URL)
//   8. Demo shopper account (`maya.chen@example.com`)
//
// Running `npm run seed` twice changes nothing and creates no duplicates.

import { randomBytes } from 'node:crypto';
import { ApiError, baseUrl, call, ensure, orgId, portalUrl, printEnv, requireAdminConfig } from './admin.mjs';

requireAdminConfig();

const webUrl = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
const webOrigin = new URL(webUrl).origin;

const MAGIC_LINK_EMAIL_HTML = `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1c1917; max-width: 520px; margin: 0 auto; padding: 24px;">
  <p style="font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase; color: #9a3412; margin: 0 0 12px;">Sundry Kitchen Goods</p>
  <h1 style="font-size: 22px; margin: 0 0 12px;">Your sign-in link for {{tenant_name}}</h1>
  <p style="line-height: 1.5; margin: 0 0 16px;">Hi {{user_name}},</p>
  <p style="line-height: 1.5; margin: 0 0 20px;">Open the link below to claim your basket, check your order, and sign in without a password. It works once and expires in {{expires_in}}.</p>
  <p style="margin: 0 0 24px;">
    <a href="{{magic_url}}" style="display: inline-block; background: #9a3412; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 600;">Continue to Sundry</a>
  </p>
  <p style="font-size: 13px; color: #57534e; line-height: 1.5;">Did not ask for this link? You can ignore this email and your account will stay as it is.</p>
</div>`;

const PROGRESSIVE_PROFILING_RULES = [
  {
    id: 'sundry_full_name',
    trigger: 'login_count >= 2',
    fields: [
      {
        key: 'full_name',
        label: 'Full name',
        type: 'text',
        required: true,
        placeholder: 'Maya Chen',
        help: 'Printed on your Sundry shipping label.',
      },
    ],
  },
  {
    id: 'sundry_phone_number',
    trigger: 'login_count >= 3',
    fields: [
      {
        key: 'phone_number',
        label: 'Phone number',
        type: 'tel',
        required: false,
        placeholder: '+1 555 010 0199',
        help: 'Used only for courier delivery alerts.',
      },
    ],
  },
];

async function main() {
  console.log(`Seeding Sundry in organization "${orgId}" (${baseUrl})...\n`);

  // 1. Storefront OAuth client (Next.js BFF + browser CORS origin for email-first & magic link).
  const scopes = ['openid', 'profile', 'email', 'offline_access', 'abac:read'];
  const redirectUris = [`${webUrl}/api/auth/callback`];
  const postLogoutRedirectUris = [`${webUrl}/`, `${webUrl}/checkout`];
  const allowedOrigins = [webOrigin];

  const { item: storefrontClient, created: clientCreated } = await ensure(
    '/admin/clients',
    (client) => client.name === 'Sundry Storefront',
    {
      name: 'Sundry Storefront',
      redirectUris,
      postLogoutRedirectUris,
      allowedOrigins,
      scopes,
      grantTypes: ['authorization_code', 'refresh_token'],
      isConfidential: true,
      requiresPkce: true,
      accessTokenFormat: 'jwt',
    },
  );

  await call('PATCH', `/admin/clients/${storefrontClient.clientId}`, {
    redirectUris,
    postLogoutRedirectUris,
    allowedOrigins,
    scopes,
    grantTypes: ['authorization_code', 'refresh_token'],
    requiresPkce: true,
    accessTokenFormat: 'jwt',
  });
  console.log(
    `[1/8] OAuth application "Sundry Storefront": ${clientCreated ? 'created' : 'updated'} (${storefrontClient.clientId})`,
  );

  // 2. Enable magic links, email-first mode, self-registration, and Sundry branding.
  await call('PATCH', '/admin/settings/branding', {
    enabled: true,
    magic_link_enabled: true,
    magic_link_only: false,
    magic_link_expiry: 900,
    email_first_mode: true,
    self_registration_enabled: true,
    primary_color: '#9a3412',
    theme: 'light',
    welcome_title: 'Welcome to Sundry',
    welcome_subtitle: 'Kitchen goods for slow mornings.',
    button_text: 'Continue',
  });

  // Application-specific branding for Sundry checkout pages.
  await call('PATCH', `/admin/clients/${storefrontClient.clientId}/branding`, {
    login: {
      enabled: true,
      primary_color: '#9a3412',
      welcome_title: 'Sign in to Sundry',
      layout: 'split-right',
    },
  });
  console.log('[2/8] Sign-in flow & branding: magic_link_enabled=true, email_first_mode=true, Sundry theme applied.');

  // 3. Passkeys, adaptive MFA fallback (`no_mfa_action: email`), and progressive profiling rules.
  await call('PATCH', '/admin/settings/auth', {
    passkey_enabled: true,
    no_mfa_action: 'email',
    progressive_profiling: {
      enabled: true,
      rules: PROGRESSIVE_PROFILING_RULES,
    },
  });

  await call('PUT', '/admin/policies/mfa', {
    requirement: 'risk_based',
    allowed_factors: ['passkey', 'push', 'totp', 'email_otp'],
    passwordless_passkey: true,
    email_otp_counts_as_mfa: true,
    trusted_device_days: 30,
  });
  console.log('[3/8] Passkeys, adaptive MFA policy (`risk_based`, `no_mfa_action: email`), and 2 progressive profiling steps configured.');

  // 4. Custom user attribute definitions (`full_name`, `phone_number`).
  const traits = [
    {
      name: 'Full name',
      slug: 'full_name',
      attributeType: 'user',
      dataType: 'string',
      description: 'Shopper full name collected on the second sign-in.',
    },
    {
      name: 'Phone number',
      slug: 'phone_number',
      attributeType: 'user',
      dataType: 'string',
      description: 'Shopper phone number collected on the third sign-in for delivery updates.',
    },
  ];
  try {
    const traitResults = [];
    for (const trait of traits) {
      const { created } = await ensure('/abac/attributes', (attr) => attr.slug === trait.slug, trait);
      traitResults.push(`${trait.slug} (${created ? 'created' : 'exists'})`);
    }
    console.log(`[4/8] Custom user traits: ${traitResults.join(', ')}.`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      console.log(
        '[4/8] Custom ABAC attribute definitions skipped (plan lacks the ABAC add-on). Progressive profiling still stores self_full_name and self_phone_number.',
      );
    } else {
      throw error;
    }
  }

  // 5. Custom branded magic-link email template + preview check.
  const templatePayload = {
    subject: 'Your Sundry sign-in link for {{tenant_name}}',
    body_html: MAGIC_LINK_EMAIL_HTML,
  };
  const preview = await call('POST', '/admin/email-templates/magic_link/preview', templatePayload);
  await call('PUT', '/admin/email-templates/magic_link', templatePayload);
  console.log(`[5/8] Magic-link email template saved (preview subject: "${preview.subject ?? templatePayload.subject}").`);

  // 6. Social sign-in provider (Google, when OAuth credentials are supplied in .env).
  const googleClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const googleClientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (googleClientId && googleClientSecret) {
    const { item: provider, created } = await ensure(
      '/admin/social-providers',
      (p) => p.provider === 'google',
      {
        provider: 'google',
        displayName: 'Google',
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        enabled: true,
        enableForOAuthApps: true,
      },
    );
    if (!created) {
      await call('PATCH', `/admin/social-providers/${provider.id ?? 'google'}`, {
        displayName: 'Google',
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        enabled: true,
        enableForOAuthApps: true,
      });
    }
    console.log(`[6/8] Social provider "Google": ${created ? 'created' : 'updated'} and enabled.`);
  } else {
    console.log(
      `[6/8] Social provider "Google": skipped (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set). Configure at ${portalUrl('integrations?section=social-login')}.`,
    );
  }

  // 7. Webhook subscription for `user.created` and `user.login` (public HTTPS URL required).
  const webhookUrl = (process.env.WEBHOOK_URL || '').trim();
  let webhookSecret;
  if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
    const { item: webhook, created } = await ensure(
      '/admin/webhooks',
      (w) => w.url === webhookUrl,
      {
        url: webhookUrl,
        events: ['user.created', 'user.login'],
        isActive: true,
        type: 'custom',
      },
    );
    if (created) {
      webhookSecret = webhook.secret;
    } else if (!process.env.LUMOAUTH_WEBHOOK_SECRET) {
      const rotated = await call('POST', `/admin/webhooks/${webhook.id}/rotate-secret`);
      webhookSecret = rotated.data.secret;
    }
    console.log(`[7/8] Webhook (${webhookUrl}): ${created ? 'created' : 'already registered'} for user.created, user.login.`);
  } else {
    console.log(
      '[7/8] Webhook skipped (set WEBHOOK_URL in .env to the public https:// address of /webhooks/lumoauth).',
    );
  }

  // 8. Demo shopper account so returning-customer flows work right away.
  const demoEmail = 'maya.chen@example.com';
  const { created: userCreated } = await ensure(
    '/admin/users',
    (user) => user.email === demoEmail,
    {
      email: demoEmail,
      name: 'Maya Chen',
      password: `${randomBytes(18).toString('base64url')}#Aa1`,
      emailVerified: true,
    },
  );
  console.log(`[8/8] Demo shopper "${demoEmail}": ${userCreated ? 'created' : 'already exists'}.`);

  // Portal-only security settings reminder (adaptive engine thresholds & CAPTCHA keys).
  console.log('\nPortal-only security settings to confirm before testing risk & bot flows:');
  console.log(`  - Adaptive security engine (enable & review new-country signal): ${portalUrl('settings/adaptive-auth')}`);
  console.log(`  - CAPTCHA & bot protection (enable magic_link + login placements): ${portalUrl('integrations/captcha')}`);

  const envOut = {
    NEXT_PUBLIC_LUMOAUTH_DOMAIN: baseUrl,
    NEXT_PUBLIC_LUMOAUTH_ORG_ID: orgId,
    NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: storefrontClient.clientId,
    LUMOAUTH_CLIENT_ID: storefrontClient.clientId,
  };
  // LumoAuth shows a secret once. Without it in .env, the seed script asks for a new one.
  if (clientCreated) {
    envOut.LUMOAUTH_CLIENT_SECRET = storefrontClient.secret;
  } else if (!process.env.LUMOAUTH_CLIENT_SECRET) {
    const rotated = await call('POST', `/admin/clients/${storefrontClient.clientId}/rotate-secret`);
    envOut.LUMOAUTH_CLIENT_SECRET = rotated.data.secret;
  }
  if (!process.env.LUMOAUTH_SECRET) {
    envOut.LUMOAUTH_SECRET = randomBytes(32).toString('hex');
  }
  if (webhookSecret) {
    envOut.LUMOAUTH_WEBHOOK_SECRET = webhookSecret;
  }

  printEnv(envOut);
}

main().catch((error) => {
  console.error('\nSeed failed:', error.message);
  process.exit(1);
});

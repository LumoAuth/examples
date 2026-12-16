#!/usr/bin/env node
/**
 * Same-day leaver offboarding helper for Northgrid.
 *
 * Demonstrates what happens when HR marks an employee (by default Omar Hassan,
 * `omar.hassan@northgrid.example.com`) as terminated:
 *   1. Blocks the account in LumoAuth (`POST /admin/users/{id}/block`), which
 *      revokes active sessions and triggers LumoAuth's Outbound SCIM push
 *      (`active: false`) to downstream applications.
 *   2. Calls `POST /admin/users/{id}/sessions/revoke` to confirm every active
 *      session is ended immediately.
 *   3. When `--local-scim` is passed (or ERP_PUBLIC_URL is unset and the local
 *      ERP SCIM receiver is running), sends the matching RFC 7644 SCIM 2.0
 *      deactivation (`PATCH /scim/v2/Users/:id`) to local `erp-sp` so you can
 *      inspect the leaver state without needing a public HTTPS tunnel.
 *
 * Usage:
 *   npm run leaver:deactivate
 *   npm run leaver:rehire
 *   node seed/leaver.mjs --email omar.hassan@northgrid.example.com --local-scim
 */

import { createAdminClient, isPublicHttpsUrl, loadEnvFile, traceStep } from './admin.mjs';

loadEnvFile();

const DOCS_HRIS = 'https://docs.lumoauth.dev/integrations/hris-sync';
const DOCS_SCIM = 'https://docs.lumoauth.dev/integrations/scim-presets';

const argv = process.argv.slice(2);
const rehire = argv.includes('--rehire');
const forceLocalScim = argv.includes('--local-scim');
const emailFlagIndex = argv.indexOf('--email');
const targetEmail = (emailFlagIndex >= 0 && argv[emailFlagIndex + 1]) || 'omar.hassan@northgrid.example.com';

const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID?.trim();
const apiKey = process.env.LUMOAUTH_API_KEY?.trim();
const erpLocalUrl = (process.env.ERP_SP_URL || `http://localhost:${process.env.ERP_PORT || 4100}`).replace(/\/+$/, '');
const erpPublicUrl = process.env.ERP_PUBLIC_URL?.trim() || '';
const scimToken = process.env.SCIM_OUTBOUND_TOKEN?.trim() || '';

async function pushLocalScimState(user, active) {
  if (!scimToken) {
    console.log('\n[local-scim] SCIM_OUTBOUND_TOKEN is empty; skipping local ERP SCIM mirror.');
    return;
  }

  const scimBase = `${erpLocalUrl}/scim/v2`;
  const headers = {
    Authorization: `Bearer ${scimToken}`,
    'Content-Type': 'application/scim+json',
    Accept: 'application/scim+json',
  };

  try {
    const filter = encodeURIComponent(`userName eq "${user.email}"`);
    const searchRes = await fetch(`${scimBase}/Users?filter=${filter}`, { headers });
    if (!searchRes.ok) {
      console.log(`\n[local-scim] Local ERP SCIM search answered HTTP ${searchRes.status}.`);
      return;
    }
    const searchJson = await searchRes.json();
    let remote = (searchJson.Resources ?? [])[0];

    if (!remote) {
      const createRes = await fetch(`${scimBase}/Users`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
          externalId: String(user.id),
          userName: user.email,
          displayName: user.name || user.email,
          active: true,
          emails: [{ value: user.email, primary: true }],
        }),
      });
      remote = await createRes.json();
      traceStep({
        step: '3a',
        title: 'Local SCIM mirror: ensured user exists on Northgrid ERP before updating status',
        method: 'POST',
        url: `${scimBase}/Users`,
        status: createRes.status,
        note: `remoteId=${remote.id}, userName=${user.email}`,
        docs: DOCS_SCIM,
      });
    }

    const patchRes = await fetch(`${scimBase}/Users/${encodeURIComponent(remote.id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'replace', path: 'active', value: active }],
      }),
    });
    const patched = await patchRes.json();
    traceStep({
      step: '3b',
      title: active
        ? 'Local SCIM mirror: reactivated employee in Northgrid ERP'
        : 'Local SCIM mirror: deactivated leaver in Northgrid ERP (`active: false`)',
      method: 'PATCH',
      url: `${scimBase}/Users/${remote.id}`,
      status: patchRes.status,
      note: `userName=${patched.userName}, active=${patched.active}${active ? "" : " (the ERP ended its sessions)"}`,
      docs: DOCS_SCIM,
    });
  } catch (err) {
    console.log(
      `\n[local-scim] Could not reach local ERP at ${erpLocalUrl} (${err instanceof Error ? err.message : err}). Start it with \`npm run dev\`.`,
    );
  }
}

async function main() {
  if (!orgId || !apiKey) {
    console.error('Set LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env first.');
    process.exit(1);
  }

  const admin = createAdminClient({ baseUrl, orgId, apiKey });
  const users = await admin.list(`/admin/users?search=${encodeURIComponent(targetEmail)}`);
  const user = users.find((u) => u.email?.toLowerCase() === targetEmail.toLowerCase());

  if (!user) {
    console.error(`User "${targetEmail}" not found in organization "${orgId}". Run \`npm run seed\` first.`);
    process.exit(1);
  }

  traceStep({
    step: '1',
    title: `Located employee "${user.email}" in LumoAuth`,
    method: 'GET',
    url: `${admin.api}/admin/users?search=${encodeURIComponent(targetEmail)}`,
    status: 200,
    note: `userId=${user.id}, name=${user.name ?? targetEmail}`,
    docs: DOCS_HRIS,
  });

  if (rehire) {
    await admin.call('POST', `/admin/users/${encodeURIComponent(user.id)}/unblock`);
    traceStep({
      step: '2',
      title: `Unblocked "${user.email}" in LumoAuth (rehire)`,
      method: 'POST',
      url: `${admin.api}/admin/users/${user.id}/unblock`,
      status: 200,
      note: 'Account is active again. LumoAuth outbound SCIM pushes `active: true` to configured targets.',
      docs: DOCS_SCIM,
    });
  } else {
    await admin.call('POST', `/admin/users/${encodeURIComponent(user.id)}/block`);
    await admin.call('POST', `/admin/users/${encodeURIComponent(user.id)}/sessions/revoke`);
    traceStep({
      step: '2',
      title: `Deactivated leaver "${user.email}" and revoked all active sessions`,
      method: 'POST',
      url: `${admin.api}/admin/users/${user.id}/block`,
      status: 200,
      note:
        'Account blocked and sessions revoked. LumoAuth ends IdP sessions, sends back-channel logout, ' +
        'and pushes SCIM `active: false` to configured outbound targets.',
      docs: DOCS_HRIS,
    });
  }

  if (forceLocalScim || !isPublicHttpsUrl(erpPublicUrl)) {
    await pushLocalScimState(user, rehire);
  } else {
    console.log(`\nLumoAuth is pushing the SCIM change asynchronously to ${erpPublicUrl}/scim/v2.`);
    console.log(`Refresh ${erpLocalUrl} to see "${user.email}" updated in the ERP directory.`);
  }
}

main().catch((err) => {
  console.error('\nLeaver workflow failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});

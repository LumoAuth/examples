// Ask LumoAuth whether a person holds a permission.
//
//   node authorization/check-a-permission/js/check.mjs
import { LumoAuthBackend } from '@lumoauth/backend';

const lumo = new LumoAuthBackend({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  secretKey: process.env.LUMOAUTH_API_KEY,
});

const permission = process.env.PERMISSION ?? 'documents.edit';

for (const [who, userId] of [
  ['editor', process.env.EDITOR_USER_ID],
  ['reader', process.env.READER_USER_ID],
]) {
  // The key asks about another person, so it names that person as the subject.
  const allowed = await lumo.permissions.check(permission, undefined, { userId });
  console.log(`${who}: ${permission} -> ${allowed ? 'allowed' : 'denied'}`);
}

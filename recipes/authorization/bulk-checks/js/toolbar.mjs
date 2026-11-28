// Ask about every button of a toolbar with one request, then ask two
// compound questions.
//
//   node authorization/bulk-checks/js/toolbar.mjs
import { LumoAuthBackend } from '@lumoauth/backend';

const lumo = new LumoAuthBackend({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  secretKey: process.env.LUMOAUTH_API_KEY,
});

// One permission for each button: view, edit, delete, share.
const buttons = (process.env.PERMISSIONS ?? 'documents.view,documents.edit,documents.delete,documents.share').split(',');
// The key asks about another person, so it names that person as the subject.
const subject = { userId: process.env.EDITOR_USER_ID };

// One request for the whole toolbar.
const { results } = await lumo.permissions.checkBulk(buttons, undefined, subject);
for (const permission of buttons) {
  console.log(`${permission} -> ${results[permission] ? 'show' : 'hide'}`);
}

// "Any of" and "all of", each with one request.
const editOrDelete = [buttons[1], buttons[2]];
const any = await lumo.permissions.checkAny(editOrDelete, undefined, subject);
const all = await lumo.permissions.checkAll(editOrDelete, undefined, subject);
console.log(`any of ${editOrDelete.join(', ')} -> ${any ? 'allowed' : 'denied'}`);
console.log(`all of ${editOrDelete.join(', ')} -> ${all ? 'allowed' : 'denied'}`);

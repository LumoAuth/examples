// Ask LumoAuth who is related to a document, and list everyone who can view it.
//
//   node authorization/share-with-relationships/js/share.mjs
import { LumoAuthBackend } from '@lumoauth/backend';

const lumo = new LumoAuthBackend({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  secretKey: process.env.LUMOAUTH_API_KEY,
});

const document = 'document:q4-report';

for (const [subject, relation] of [
  ['user:maya', 'editor'], // Maya is the owner. An owner is also an editor.
  ['user:noah', 'viewer'], // Noah is an editor. An editor is also a viewer.
  ['user:noah', 'owner'],
  ['user:priya', 'viewer'], // Priya is a viewer of the folder of the document.
  ['user:priya', 'editor'],
]) {
  const allowed = await lumo.zanzibar.check({ object: document, relation, subject });
  console.log(`${subject} ${relation} of ${document} -> ${allowed ? 'allowed' : 'denied'}`);
}

// The answer of expand is a tree. Its leaves hold the subjects.
const subjects = (node) => [...(node.subjects ?? []), ...(node.children ?? []).flatMap(subjects)];
const tree = await lumo.zanzibar.expand({ object: document, relation: 'viewer' });
console.log(`can view ${document}: ${[...new Set(subjects(tree))].join(', ')}`);

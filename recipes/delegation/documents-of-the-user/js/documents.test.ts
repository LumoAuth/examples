// The rule of `list_documents`, tested without a network and without LumoAuth.
//
//   cd delegation/documents-of-the-user/js && npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listDocuments, type Caller } from './documents.ts';

const ISSUER = 'https://login.example.com';
const agent = { sub: 'agent_agt_0123456789abcdef' };

/** The verified claims of a token for a user from your identity provider. */
const forUser = (sub: string, iss = ISSUER): Caller => ({
  sub: '0197a1c4-5e2b-7c3a-9f41-6d2e8b7a4c10',
  isAgent: false,
  act: agent,
  subjectOrigin: { iss, sub },
  claims: {},
});

const titles = (caller: Caller) => {
  const decision = listDocuments(caller, ISSUER);
  assert.equal(decision.ok, true);
  return decision.ok ? decision.documents.map((document) => document.title) : [];
};

test('a user gets the documents of the own organization', () => {
  assert.deepEqual(titles(forUser('user_ada')), ['Acme roadmap', 'Acme price list']);
});

test('a user of another organization gets none of them', () => {
  const globex = titles(forUser('user_ben'));
  assert.deepEqual(globex, ['Globex contract']);
  assert.equal(globex.some((title) => title.startsWith('Acme')), false);
});

test('a user that the tool does not know is refused', () => {
  const decision = listDocuments(forUser('user_eve'), ISSUER);
  assert.deepEqual([decision.ok, decision.ok ? '' : decision.error], [false, 'organization_unknown']);
});

test('the same user ID from another issuer is refused', () => {
  const decision = listDocuments(forUser('user_ada', 'https://other.example.com'), ISSUER);
  assert.deepEqual([decision.ok, decision.ok ? '' : decision.error], [false, 'organization_unknown']);
});

test('the agent\'s own token, which names no user, is refused', () => {
  const own: Caller = { sub: agent.sub, isAgent: true, act: null, subjectOrigin: null, claims: {} };
  const decision = listDocuments(own, ISSUER);
  assert.deepEqual([decision.ok, decision.ok ? '' : decision.error], [false, 'user_required']);
});

test('a token of a user without an agent in "act" is refused', () => {
  const decision = listDocuments({ ...forUser('user_ada'), act: null }, ISSUER);
  assert.deepEqual([decision.ok, decision.ok ? '' : decision.error], [false, 'user_required']);
});

test('a member of a LumoAuth customer organization gets the rows of "org_id"', () => {
  const member: Caller = { sub: '0197a1c4-0000-7000-8000-000000000001', isAgent: false, act: agent, subjectOrigin: null, claims: { org_id: '42', org_slug: 'acme' } };
  const rows = [
    { id: 'doc_7', organization: 'lumoauth:42', title: 'Plan of organization 42' },
    { id: 'doc_8', organization: 'lumoauth:43', title: 'Plan of organization 43' },
  ];
  const decision = listDocuments(member, ISSUER, rows);
  assert.deepEqual(decision.ok ? decision.documents.map((document) => document.id) : [], ['doc_7']);
});

test('a user token without "org_id" and without an origin is refused', () => {
  const decision = listDocuments({ sub: '0197a1c4-0000-7000-8000-000000000002', isAgent: false, act: agent, subjectOrigin: null, claims: {} }, ISSUER);
  assert.deepEqual([decision.ok, decision.ok ? '' : decision.error], [false, 'organization_unknown']);
});

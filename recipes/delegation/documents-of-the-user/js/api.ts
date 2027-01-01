// The API of the tool `list_documents`. An agent calls it with an access
// token of LumoAuth. The API verifies the token, then returns only the
// documents of the organization of the user that the token names.
//
//   cd delegation/documents-of-the-user/js && npm install && npm run api
import { createServer } from 'node:http';
import { createBearerAuthenticator } from '@lumoauth/agent';
import { listDocuments } from './documents.ts';

const port = Number(process.env.PORT ?? 4010);
/** The address of this API. A token is accepted only when LumoAuth issued it for this address (`aud`). */
const audience = process.env.DOCUMENTS_API_URL ?? `http://localhost:${port}`;
const usersIssuer = process.env.USERS_ISSUER ?? '';
if (usersIssuer === '') {
  console.error('Set USERS_ISSUER to the issuer of your identity provider. The setup script prints it.');
  process.exit(1);
}

// LumoAuth's part, checked here on every request: the signature against the
// keys of your organization, the issuer, the expiry, the audience, and the
// scope that this tool needs. It reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
const authenticator = createBearerAuthenticator({ audience, requiredScopes: ['documents:read'] });

const server = createServer(async (request, response) => {
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    response.end(JSON.stringify(body));
  };
  if (request.method !== 'POST' || request.url !== '/tools/list_documents') return send(404, { error: 'not_found' });

  const result = await authenticator.authenticate({
    method: 'POST',
    url: request.url,
    origin: audience,
    authorization: request.headers.authorization,
    dpop: typeof request.headers.dpop === 'string' ? request.headers.dpop : null,
  });
  if (!result.ok) return send(result.status, result.body, result.headers);

  // The tool's part: choose the rows from the verified claims. The request has no body that could name a customer.
  const decision = listDocuments(result.principal, usersIssuer);
  if (!decision.ok) return send(decision.status, { error: decision.error, error_description: decision.description });
  send(200, { organization: decision.organization, documents: decision.documents });
});

server.listen(port, () => console.log(`list_documents is at ${audience}/tools/list_documents`));

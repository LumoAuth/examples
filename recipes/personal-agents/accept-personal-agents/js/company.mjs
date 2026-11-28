// Serves the two discovery documents of the Personal Agent Protocol on your
// own domain. LumoAuth builds them; this server fetches and passes them on.
//
//   node personal-agents/accept-personal-agents/js/company.mjs
//
// Put it behind https://<COMPANY_DOMAIN>. In production a proxy rule of your
// web server or CDN does the same job.
import { createServer } from 'node:http';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const orgId = process.env.LUMOAUTH_ORG_ID;
const domain = process.env.COMPANY_DOMAIN ?? 'shop.example.com';
const port = Number(process.env.PORT ?? 3000);

const documents = `${baseUrl}/orgs/${orgId}/api/v1/poppy/documents/${domain}`;
const paths = {
  '/.well-known/poppy.json': `${documents}/poppy.json`,
  '/.well-known/oauth-protected-resource': `${documents}/oauth-protected-resource`,
};

createServer(async (req, res) => {
  const source = paths[new URL(req.url, 'http://localhost').pathname];
  if (!source) {
    res.writeHead(404).end();
    return;
  }
  // Pass the document on. A redirect would not work: a poppy.json describes
  // the host that serves it, so the agent must read it from your domain.
  const answer = await fetch(source);
  res.writeHead(answer.status, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' });
  res.end(await answer.text());
}).listen(port, () => console.log(`Serving the documents of ${domain} on port ${port}`));

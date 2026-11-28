// Discovers a Company as a personal agent does: from its domain alone, to
// the address where the agent signs its user in.
//
//   node personal-agents/accept-personal-agents/js/discover.mjs
//
// COMPANY_URL is the address of your website, for example
// https://shop.example.com.
const company = (process.env.COMPANY_URL ?? 'https://shop.example.com').replace(/\/+$/, '');

const getJson = async (url) => {
  const answer = await fetch(url, { redirect: 'manual' });
  if (answer.status !== 200) throw new Error(`${url} answered ${answer.status}`);
  return answer.json();
};

// 1. The Company document names the company, its issuer and its scopes.
const poppy = await getJson(`${company}/.well-known/poppy.json`);
console.log(`company: ${poppy.organization.name} (${poppy.organization.domain})`);
console.log(`issuer: ${poppy.auth.issuer}`);
console.log(`scopes: ${Object.keys(poppy.auth.scopes).join(', ')}`);

// 2. The protected resource metadata of the domain names the same issuer.
const resource = await getJson(`${company}/.well-known/oauth-protected-resource`);
console.log(`resource metadata names the issuer: ${resource.authorization_servers.includes(poppy.auth.issuer)}`);

// 3. The issuer's own metadata lists the domain: the link holds from both
//    sides, so another site cannot claim this issuer.
const issuer = new URL(poppy.auth.issuer);
const metadata = await getJson(`${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname}`);
console.log(`issuer lists the domain: ${(metadata.protected_resources ?? []).includes(`https://${poppy.organization.domain}`)}`);
console.log(`sign-in starts at: ${metadata.authorization_endpoint}`);

// 4. The tasks endpoint says which tasks the company does not offer. It
//    answers only a request with a Poppy-Session header.
console.log(`tasks: ${poppy.tasks?.endpoint ?? 'none'}`);

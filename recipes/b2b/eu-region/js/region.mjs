// Points the agent SDK at the EU region, gets a token, and checks its issuer.
//
//   node b2b/eu-region/js/region.mjs
import { LumoAgent, decodeJwt } from '@lumoauth/agent';

// The EU region has its own address. An organization exists in one region
// only, so the address and the organization belong together. The other
// clients take the same option: `baseUrl` in LumoAuthBackend and in
// @lumoauth/client.
const baseUrl = process.env.LUMOAUTH_URL ?? 'https://eu.app.lumoauth.dev';

// Reads LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent({ baseUrl });
console.log(`server: ${baseUrl}`);

// The issuer of the token names the region that signed it.
const token = await agent.authenticate();
console.log(`issuer: ${decodeJwt(token).claims.iss}`);

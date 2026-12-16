import { BackendAuthModule, LumoAuthAuthenticationError, LumoAuthBackend } from "@lumoauth/backend";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { data, redirectDocument } from "react-router";
import { env } from "./env.server";
import type { Session } from "./session.server";

export const redirectUri = `${env.appUrl}/auth/callback`;

/** The OAuth calls: authorization URL, code exchange, refresh, revocation, end of session. */
export const auth = new BackendAuthModule({
  baseUrl: env.baseUrl,
  orgId: env.orgId,
  clientId: env.clientId,
});

const keys = createRemoteJWKSet(new URL(auth.address.wellKnown("jwks.json")));

/** Checks the ID token of a sign-in: signature, issuer, audience, expiry and nonce. */
export async function verifyIdToken(idToken: string, nonce: string) {
  const { payload } = await jwtVerify(idToken, keys, {
    issuer: auth.address.issuer,
    audience: env.clientId,
    requiredClaims: ["sub", "exp"],
  });
  if (payload.nonce !== nonce) throw new Error("The ID token belongs to another sign-in.");
  return payload as typeof payload & { sub: string; email?: string };
}

/** Sends a signed-out visitor to the sign-in. */
export function requireSession(session: Session | null): Session {
  if (!session) throw redirectDocument("/auth/login");
  return session;
}

/** Asks LumoAuth whether the signed-in person holds a permission. Answers 403 if not. */
export async function requirePermission(session: Session | null, permission: string) {
  const { accessToken } = requireSession(session);
  const lumo = new LumoAuthBackend({
    baseUrl: env.baseUrl,
    orgId: env.orgId,
    secretKey: accessToken,
    cache: false,
  });
  const allowed = await lumo.permissions.check(permission).catch((error) => {
    // The access token was revoked, for example because the LumoAuth session ended.
    if (error instanceof LumoAuthAuthenticationError) throw redirectDocument("/auth/login");
    throw error;
  });
  if (!allowed) throw data(`You need the permission ${permission}.`, { status: 403 });
}

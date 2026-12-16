import { BackendAuthModule, LumoAuthAuthenticationError, LumoAuthBackend } from '@lumoauth/backend'
import type { H3Event } from 'h3'
import { createRemoteJWKSet, jwtVerify } from 'jose'

const { lumoauth, sessionPassword, appUrl } = useRuntimeConfig()
if (!lumoauth.orgId || !lumoauth.clientId || sessionPassword.length < 32) {
  throw new Error(
    'Copy .env.example to .env and set NUXT_LUMOAUTH_ORG_ID, NUXT_LUMOAUTH_CLIENT_ID and NUXT_SESSION_PASSWORD (at least 32 characters).',
  )
}

export const appOrigin = appUrl.replace(/\/+$/, '')
export const redirectUri = `${appOrigin}/auth/callback`
// Empty for a public (PKCE-only) client such as the Starter App.
export const clientSecret = lumoauth.clientSecret || undefined

/** The OAuth calls: authorization URL, code exchange, refresh, revocation, end of session. */
export const auth = new BackendAuthModule({
  baseUrl: lumoauth.url,
  orgId: lumoauth.orgId,
  clientId: lumoauth.clientId,
})

const keys = createRemoteJWKSet(new URL(auth.address.wellKnown('jwks.json')))

/** Checks the ID token of a sign-in: signature, issuer, audience, expiry and nonce. */
export async function verifyIdToken(idToken: string, nonce: string) {
  const { payload } = await jwtVerify(idToken, keys, {
    issuer: auth.address.issuer,
    audience: lumoauth.clientId,
    requiredClaims: ['sub', 'exp'],
  })
  if (payload.nonce !== nonce) throw new Error('The ID token belongs to another sign-in.')
  return payload as typeof payload & { sub: string, email?: string }
}

/** The session of the request. Answers 401 without one. */
export function requireSession(event: H3Event): AppSession {
  const { session } = event.context
  if (!session) throw createError({ statusCode: 401, message: 'Sign in first.' })
  return session
}

/** Asks LumoAuth whether the signed-in person holds a permission. Answers 403 if not. */
export async function requirePermission(event: H3Event, permission: string) {
  const { accessToken } = requireSession(event)
  const lumo = new LumoAuthBackend({
    baseUrl: lumoauth.url,
    orgId: lumoauth.orgId,
    secretKey: accessToken,
    cache: false,
  })
  const allowed = await lumo.permissions.check(permission).catch((error) => {
    // The access token was revoked, for example because the LumoAuth session ended.
    if (error instanceof LumoAuthAuthenticationError) throw createError({ statusCode: 401, message: 'Sign in again.' })
    throw error
  })
  if (!allowed) throw createError({ statusCode: 403, message: `You need the permission ${permission}.` })
}

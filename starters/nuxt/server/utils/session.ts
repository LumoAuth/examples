import { LumoAuthApiError } from '@lumoauth/backend'
import type { TokenResponse } from '@lumoauth/backend'
import type { H3Event, SessionConfig } from 'h3'

export interface AppSession {
  user: { id: string, email?: string }
  accessToken: string
  /** When the access token expires, in milliseconds. */
  expiresAt: number
  refreshToken?: string
  idToken?: string
}

declare module 'h3' {
  interface H3EventContext {
    /** Set by server/middleware/session.ts. */
    session: AppSession | null
  }
}

const REFRESH_BEFORE = 60_000

// h3 encrypts these cookies, so the browser holds them and cannot read them.
const encryptedCookie = (name: string, maxAge: number): SessionConfig => ({
  name,
  maxAge,
  password: useRuntimeConfig().sessionPassword,
  sessionHeader: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: appOrigin.startsWith('https:'), path: '/' },
})
const SESSION = encryptedCookie('session', 7 * 24 * 60 * 60)

/** What the callback needs from the request that started the sign-in. Expires after ten minutes. */
export const useSignIn = (event: H3Event) =>
  useSession<{ state: string, nonce: string, codeVerifier: string }>(event, encryptedCookie('signin', 600))

export async function saveSession(event: H3Event, session: AppSession) {
  await updateSession(event, SESSION, session)
  // A browser drops a cookie above 4096 bytes without a message.
  if ((await sealSession(event, SESSION)).length > 4000) {
    throw new Error('The session cookie is too large. Remove claims from the tokens, or keep sessions in a store.')
  }
}

export const endSession = (event: H3Event) => clearSession(event, SESSION)

export const tokensOf = (tokens: TokenResponse) => ({
  accessToken: tokens.access_token,
  expiresAt: Date.now() + tokens.expires_in * 1000,
  ...(tokens.refresh_token && { refreshToken: tokens.refresh_token }),
  ...(tokens.id_token && { idToken: tokens.id_token }),
})

/** The session of the request, with an access token that is still valid. */
export async function readSession(event: H3Event): Promise<AppSession | null> {
  if (!getCookie(event, 'session')) return null
  const { data } = await getSession<AppSession>(event, SESSION)
  if (!data.user || !data.accessToken) return null
  const session = data as AppSession
  if (session.expiresAt - Date.now() > REFRESH_BEFORE) return session

  const tokens = session.refreshToken ? await refresh(session.refreshToken) : null
  if (!tokens) {
    await endSession(event)
    return null
  }
  const renewed = { ...session, ...tokensOf(tokens) }
  await saveSession(event, renewed)
  return renewed
}

// A refresh token works once: LumoAuth ends the session when it sees one again.
// Requests that the browser sends at the same time carry the same cookie, so
// they share one refresh. With several servers, share this through a store.
const refreshes = new Map<string, Promise<TokenResponse | null>>()

function refresh(refreshToken: string) {
  let pending = refreshes.get(refreshToken)
  if (!pending) {
    pending = auth.refreshToken(refreshToken, { clientSecret }).catch((error) => {
      // Expired or revoked: the person signs in again.
      if (error instanceof LumoAuthApiError && error.code === 'invalid_grant') return null
      refreshes.delete(refreshToken) // For example a network error: the next request tries again.
      throw error
    })
    refreshes.set(refreshToken, pending)
    setTimeout(() => refreshes.delete(refreshToken), 60_000)
  }
  return pending
}

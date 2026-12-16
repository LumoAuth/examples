import { generateState } from '@lumoauth/backend'

export default defineEventHandler(async (event) => {
  const nonce = generateState()
  // Creates the PKCE verifier and the state.
  const { url, state, codeVerifier } = await auth.buildAuthorizationUrl({ redirectUri, extraParams: { nonce } })
  const signIn = await useSignIn(event)
  await signIn.update({ state, nonce, codeVerifier })
  return sendRedirect(event, url)
})

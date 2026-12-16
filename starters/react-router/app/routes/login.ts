import { generateState } from "@lumoauth/backend";
import { redirect } from "react-router";
import { auth, redirectUri } from "~/lumoauth.server";
import { signInCookie } from "~/session.server";

export async function loader() {
  const nonce = generateState();
  // Creates the PKCE verifier and the state.
  const { url, state, codeVerifier } = await auth.buildAuthorizationUrl({ redirectUri, extraParams: { nonce } });
  return redirect(url, { headers: { "Set-Cookie": await signInCookie({ state, nonce, codeVerifier }) } });
}

const KEY = 'papertrail.doc';

/**
 * The document of a shared link (`/?doc=brand-guidelines`). It waits in
 * sessionStorage while the person signs in, because LumoAuth returns the
 * browser to `/auth/callback` and not to the link.
 */
export function readTargetDoc(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get('doc');
  if (fromUrl) sessionStorage.setItem(KEY, fromUrl);
  return fromUrl ?? sessionStorage.getItem(KEY);
}

export function forgetTargetDoc(): void {
  sessionStorage.removeItem(KEY);
}

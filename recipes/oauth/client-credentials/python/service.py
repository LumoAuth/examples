"""A backend service gets a token of its own, and another service verifies it.

    python oauth/client-credentials/python/service.py
"""
import os
import time

from lumoauth import LumoAuth, LumoAuthApiError, verify_access_token

# Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID. The token endpoint takes no API key.
lumo = LumoAuth()
client_id = os.environ["CLIENT_ID"]
client_secret = os.environ["CLIENT_SECRET"]

# The calling service keeps the token until one minute before expiry, then asks again.
cached = {}


def get_token() -> str:
    if cached and cached["expires_at"] - 60 > time.time():
        return cached["token"]
    answer = lumo.auth.client_credentials(client_id, client_secret, scopes=["reports:read"])
    cached.update(token=answer["access_token"], expires_at=time.time() + answer["expires_in"])
    print(f"token: scope {answer['scope']}, expires in {answer['expires_in']} s")
    return cached["token"]


token = get_token()
print(f"second call: {'the cached token' if get_token() == token else 'a new token'}")

# The receiving service: it checks the signature, the issuer, the expiry and
# the audience with the published keys. Without a `resource` in the token
# request, the audience is the client ID of the caller.
claims = verify_access_token(token, issuer=lumo.issuer, resource=client_id)
if not claims.has_scope("reports:read"):
    raise SystemExit("The token lacks reports:read.")
print(f"verified: client {claims.client_id}, scope {claims.scope}")

# The application may not request this scope, so the server refuses.
try:
    lumo.auth.client_credentials(client_id, client_secret, scopes=["reports:write"])
    print("reports:write -> granted")
except LumoAuthApiError as error:
    print(f"reports:write -> refused ({error.code})")

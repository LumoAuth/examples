"""An application asks for a token with a signed assertion in place of its
client secret. Then it shows assertions that LumoAuth refuses.

    python oauth/private-key-jwt/python/assertion.py
"""
import os

from lumoauth import ClientAssertionSigner, LumoAuth, LumoAuthApiError

lumo = LumoAuth()  # reads LUMOAUTH_URL and LUMOAUTH_ORG_ID
client_id = os.environ["CLIENT_ID"]

# The signer holds the private key. The key ID tells LumoAuth which of the
# registered public keys verifies the signature.
signer = ClientAssertionSigner.from_pem(os.environ["CLIENT_PRIVATE_KEY"], key_id=os.environ["CLIENT_KEY_ID"])
print(f"key: {signer.alg}, kid {signer.key_id}")


def token_request(assertion):
    """The client credentials grant, with the assertion in place of the secret."""
    try:
        return lumo.auth.client_credentials(client_id, scopes=["payroll:read"], client_assertion=assertion)
    except LumoAuthApiError as error:
        return error


def status(answer):
    return "200" if isinstance(answer, dict) else f"{answer.status_code} {answer.code}"


# 1. A new assertion for each request: iss and sub are the client ID, aud is
#    the issuer, and it is valid for 60 seconds.
assertion = signer.create(client_id, lumo.issuer)
token = token_request(assertion)
print(f"token: {token['token_type']}, scope {token['scope']}, no secret sent")

# 2. An assertion works once. A copy of it is refused.
print(f"the same assertion again: {status(token_request(assertion))}")

# 3. The audience is the issuer alone. An assertion for the address of the
#    token endpoint is refused, so it cannot be replayed at another server.
print(f"an assertion for the token endpoint: {status(token_request(signer.create(client_id, lumo.issuer + '/oauth/token')))}")

# 4. A key that is not registered for the application is refused.
other = ClientAssertionSigner.generate("RS256", key_id=os.environ["CLIENT_KEY_ID"])
print(f"an assertion signed with another key: {status(token_request(other.create(client_id, lumo.issuer)))}")

"""Read the public keys that sign the tokens of your organization, and verify
a token with them. The private keys stay in your key service.

    python b2b/keys-in-your-kms/python/keys.py
"""

import os

import jwt
import requests

issuer = f"{os.environ['LUMOAUTH_URL'].rstrip('/')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"

# The discovery document names the address of the key set.
discovery = requests.get(f"{issuer}/.well-known/openid-configuration", timeout=10).json()
jwks_uri = discovery["jwks_uri"]
print(f"key set: {jwks_uri}")

# During a rotation the set holds the old key and the new key.
for key in requests.get(jwks_uri, timeout=10).json()["keys"]:
    print(f"key: {key['kid']} ({key['alg']}, {key['kty']})")

# PyJWKClient picks the key by the `kid` of the token. When a token names a
# key that it has not seen, it reads the key set again, as after a rotation.
token = os.environ["ACCESS_TOKEN"]
signing_key = jwt.PyJWKClient(jwks_uri).get_signing_key_from_jwt(token)
# An API also checks `aud`. This program accepts a token for any audience.
claims = jwt.decode(
    token,
    signing_key.key,
    algorithms=[signing_key.algorithm_name],
    issuer=issuer,
    options={"verify_aud": False},
)
header = jwt.get_unverified_header(token)
print(f"token: signed with {header['kid']} ({header['alg']}), valid, subject {claims['sub']}")

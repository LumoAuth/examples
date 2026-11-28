"""The entry service exchanges the token of a request for a transaction
token. An internal service verifies the transaction token.

    python delegation/transaction-tokens/python/txn.py
"""
import json
import os

import jwt
import requests

issuer = f"{os.environ.get('LUMOAUTH_URL', 'https://app.lumoauth.dev')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"


def transaction_token(azd: dict) -> requests.Response:
    """1. The entry service. It received USER_ACCESS_TOKEN with a request, and
    signs in with its own client ID and secret."""
    return requests.post(
        f"{issuer}/oauth/token",
        auth=(os.environ["GATEWAY_CLIENT_ID"], os.environ["GATEWAY_CLIENT_SECRET"]),
        data={
            "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
            "subject_token": os.environ["USER_ACCESS_TOKEN"],
            "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
            "requested_token_type": "urn:ietf:params:oauth:token-type:txn_token",
            "purpose": "schedule-meeting",
            # The context can only be narrower than the scope of the incoming token.
            "azd": json.dumps(azd),
        },
        timeout=10,
    )


answer = transaction_token({"scope": "calendar:read"})
answer.raise_for_status()
body = answer.json()
print(f"transaction token: {body['issued_token_type'].split(':')[-1]}, expires in {body['expires_in']} seconds")

# 2. An internal service. It accepts only a transaction token of this
#    organization: the right type, issuer and audience, and not expired.
token = body["access_token"]
if jwt.get_unverified_header(token).get("typ") != "txn_token+jwt":
    raise SystemExit("not a transaction token")
key = jwt.PyJWKClient(f"{issuer}/.well-known/jwks.json").get_signing_key_from_jwt(token)
claims = jwt.decode(token, key, algorithms=["RS256", "ES256"], issuer=issuer, audience=f"{issuer}/txn")
print(f"verified: transaction {claims['txn']}, purpose {claims['purp']}")
print(f"for {claims['sub']}, scope {claims['azd']['scope']}, requested by {claims['req_ctx']['req_wl']}")

# A context that is wider than the incoming token is refused.
wider = transaction_token({"scope": "calendar:read admin:everything"})
print(f"wider scope: {wider.status_code} {wider.json()['error']}")

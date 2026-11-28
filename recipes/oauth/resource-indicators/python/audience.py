"""Ask for a token for one API, then show which API accepts it.

    python oauth/resource-indicators/python/audience.py
"""
import os

import requests
from lumoauth import LumoAuth, LumoAuthTokenError, verify_access_token

issuer = LumoAuth().issuer  # from LUMOAUTH_URL and LUMOAUTH_ORG_ID
orders = "https://orders.example.com"
billing = "https://billing.example.com"

# The client names the API in the token request. The SDK has no parameter
# for `resource` in this grant, so the request is a plain POST.
response = requests.post(
    f"{issuer}/oauth/token",
    auth=(os.environ["CLIENT_ID"], os.environ["CLIENT_SECRET"]),
    data={"grant_type": "client_credentials", "scope": "orders:read", "resource": orders},
)
response.raise_for_status()
token = response.json()["access_token"]
print(f"requested resource: {orders}")

# Each API verifies the token with its own identifier as the audience.
for name, resource in (("orders API", orders), ("billing API", billing)):
    try:
        claims = verify_access_token(token, issuer=issuer, resource=resource)
        print(f"{name}: accepted, audience {' '.join(claims.aud)}")
    except LumoAuthTokenError:
        print(f"{name}: refused")

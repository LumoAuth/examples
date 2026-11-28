"""Point the SDK at the custom domain of your organization, and compare its
addresses with the discovery document that LumoAuth serves there.

    python sign-in/custom-domain/python/domain.py
"""
import os

import requests
from lumoauth import LumoAuth

# One option. With a custom domain, no address carries /orgs/<organization>,
# and the base URL and the organization are not used. Without one, the SDK
# uses the platform address. (The SDK also reads LUMOAUTH_CUSTOM_DOMAIN by itself.)
lumo = LumoAuth(custom_domain=os.environ.get("LUMOAUTH_CUSTOM_DOMAIN"))

issuer = lumo.issuer
url = lumo.auth.authorization_url(client_id=os.environ["LUMOAUTH_CLIENT_ID"], redirect_uri="http://localhost:3000/auth/callback")
sign_in = url.split("?")[0]
print(f"Issuer: {issuer}")
print(f"Sign-in address: {sign_in}")

# The issuer names the place of the discovery document, on both kinds of address.
discovery = f"{issuer}/.well-known/openid-configuration"
metadata = requests.get(discovery).json()
print(f"Discovery document: {discovery}")
print(f"Same issuer in the discovery document: {'yes' if metadata['issuer'] == issuer else 'no'}")
print(f"Same sign-in address in the discovery document: {'yes' if metadata['authorization_endpoint'] == sign_in else 'no'}")

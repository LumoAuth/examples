"""The Payouts API. It verifies the access token of each request. Before it
sends money, it checks how and when the person signed in. When that is not
enough, it answers with a step-up challenge (RFC 9470)."""

import os
import time

from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse
from lumoauth import LumoAuth
from lumoauth.fastapi import AccessTokenClaims, require_access_token

# The identifier of this API. Tokens name it as their audience.
API_RESOURCE = os.environ.get("API_RESOURCE", "https://payouts.example.com")
# A payout needs a second factor that is at most this old, in seconds.
MAX_AGE = int(os.environ.get("MAX_AGE", "300"))
# An authenticator app (tier 3) or a stronger factor.
STRONG_ENOUGH = {"urn:lumoauth:acr:mfa", "urn:lumoauth:acr:mfa:strong", "urn:lumoauth:acr:mfa:phr"}

# Verifies the signature, the issuer, the expiry and the audience of the token.
token = require_access_token(issuer=LumoAuth().issuer, resource=API_RESOURCE)

api = FastAPI()


@api.get("/balance")
def balance(claims: AccessTokenClaims = Depends(token)):
    """Any signed-in person may read the balance."""
    return {"balance": "1,250.00 EUR", "amr": claims.claims.get("amr", [])}


@api.post("/payouts")
def payouts(claims: AccessTokenClaims = Depends(token)):
    """acr names the strongest factor of the sign-in. auth_time is when the person signed in."""
    acr = claims.claims.get("acr")
    auth_time = claims.claims.get("auth_time")
    recent = isinstance(auth_time, int) and time.time() - auth_time <= MAX_AGE
    if acr not in STRONG_ENOUGH or not recent:
        # The challenge tells the app what to ask LumoAuth for.
        challenge = (
            'Bearer error="insufficient_user_authentication", '
            'error_description="A recent second factor is required", '
            f'acr_values="urn:lumoauth:acr:mfa", max_age="{MAX_AGE}"'
        )
        return JSONResponse({"error": "insufficient_user_authentication"}, status_code=401, headers={"WWW-Authenticate": challenge})
    return JSONResponse({"payout": "sent", "amount": "250.00 EUR", "acr": acr, "amr": claims.claims.get("amr", [])}, status_code=201)

"""The Reports API. It verifies the access token of each request with the
published keys of the organization: no call to LumoAuth for each request.
"""
import os

from fastapi import Depends, FastAPI
from lumoauth import AccessTokenClaims, AccessTokenVerifier, LumoAuth
from lumoauth.fastapi import require_access_token

# The verifier reads the discovery document once and caches the key set.
# A token with a key ID that it has not seen makes it fetch the keys again.
verifier = AccessTokenVerifier(
    LumoAuth().issuer,  # from LUMOAUTH_URL and LUMOAUTH_ORG_ID
    # The identifier of this API. The token must name it as its audience.
    os.environ.get("API_RESOURCE", "https://reports.example.com"),
)


def require_token(scope: str):
    """Verifies the token of the request, then checks the scope of the route."""
    return Depends(require_access_token(resource=verifier.resource, verifier=verifier, scopes=[scope]))


def caller(claims: AccessTokenClaims) -> dict:
    """What the API learned from the token: who calls, with which scopes, whether
    the caller is an agent, and who acts for the subject (the `act` claim)."""
    return {
        "subject": claims.sub,
        "scopes": list(claims.scopes),
        "agent": claims.is_agent,
        "actors": [actor["sub"] for actor in claims.act_chain],
    }


app = FastAPI()


@app.get("/reports")
def read_reports(claims: AccessTokenClaims = require_token("reports:read")):
    return caller(claims)


@app.post("/reports", status_code=201)
def write_report(claims: AccessTokenClaims = require_token("reports:write")):
    return caller(claims)

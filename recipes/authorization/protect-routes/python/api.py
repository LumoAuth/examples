"""An API in FastAPI with three routes: one for everybody, one for a valid
access token, and one that needs the permission documents.edit.

    python authorization/protect-routes/python/api.py
"""

import os

import uvicorn
from fastapi import Depends, FastAPI, HTTPException
from lumoauth import LumoAuth
from lumoauth.fastapi import AccessTokenClaims, require_access_token

issuer = f"{os.environ['LUMOAUTH_URL'].rstrip('/')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"
# The address of this API. A token is valid here only when its `aud` names it.
audience = os.environ.get("API_AUDIENCE", "http://localhost:3001")
permission = os.environ.get("PERMISSION", "documents.edit")

# The dependency checks the signature with the key set of the organization,
# and the issuer, the audience and the expiry. It answers 401 otherwise.
token = require_access_token(issuer=issuer, resource=audience)
# The API key asks LumoAuth about the person that the token names.
lumo = LumoAuth()


def require_permission(slug: str):
    """A dependency that answers 403 when the person does not hold `slug`."""

    def check(claims: AccessTokenClaims = Depends(token)) -> AccessTokenClaims:
        if not lumo.permissions.check(slug, user_id=claims.sub):
            raise HTTPException(status_code=403, detail={"error": "forbidden", "permission": slug})
        return claims

    return check


app = FastAPI()


@app.get("/public")
def public():
    return {"message": "Hello, everybody."}


@app.get("/me")
def me(claims: AccessTokenClaims = Depends(token)):
    return {"sub": claims.sub}


@app.put("/documents/{document_id}")
def edit(document_id: str, claims: AccessTokenClaims = Depends(require_permission(permission))):
    return {"document": document_id, "saved": True}


if __name__ == "__main__":
    uvicorn.run(app, port=int(os.environ.get("PORT", "3001")))

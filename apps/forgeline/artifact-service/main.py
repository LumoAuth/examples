"""Forgeline artifact-service (Python, FastAPI).

POST /v1/artifacts publishes the image of a build. It needs a token with the
audience ARTIFACT_SERVICE_RESOURCE and the scope artifacts:publish.

The service verifies tokens with the public keys of the organization. It holds
no client secret and no API key.
"""

from __future__ import annotations

import hashlib
import os
from typing import Any, Dict

from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, Field

from lumoauth import AccessTokenClaims, AccessTokenVerifier, LumoAuth
from lumoauth.fastapi import require_access_token

BASE_URL = os.environ.get("LUMOAUTH_URL", "").strip().rstrip("/") or "https://app.lumoauth.dev"
ORG_ID = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
RESOURCE = (
    os.environ.get("ARTIFACT_SERVICE_RESOURCE", "").strip()
    or "https://artifacts.forgeline.example.com"
)

if ORG_ID:
    # A token for another service has another audience and gets a 401 here.
    verify_token = require_access_token(
        resource=RESOURCE,
        verifier=AccessTokenVerifier(LumoAuth(base_url=BASE_URL, org_id=ORG_ID).issuer, RESOURCE),
        scopes=["artifacts:publish"],
    )
else:

    async def verify_token() -> AccessTokenClaims:
        raise HTTPException(503, "artifact-service is missing LUMOAUTH_ORG_ID.")


class ArtifactRequest(BaseModel):
    build_id: str = Field(pattern=r"^bld_[0-9a-f]{12}$")
    service: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,62}$")
    ref: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$")


app = FastAPI(title="Forgeline artifact-service")


@app.get("/healthz")
def health() -> Dict[str, Any]:
    return {"ok": True, "service": "artifact-service", "configured": bool(ORG_ID), "audience": RESOURCE}


@app.post("/v1/artifacts")
async def publish_artifact(
    payload: ArtifactRequest,
    request: Request,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    # The example has no image registry, so the digest covers the build data.
    content = f"{payload.build_id}:{payload.service}:{payload.ref}"
    digest = "sha256:" + hashlib.sha256(content.encode()).hexdigest()
    return {
        "ok": True,
        "artifact_digest": digest,
        "image_ref": f"registry.northwind-labs.example.com/{payload.service}@{digest}",
        "how_this_works": [
            {
                "hop": "gateway -> artifact-service",
                "service": "artifact-service",
                "action": "Verified the token and published the image",
                "method": request.method,
                "url": str(request.url),
                "status": 200,
                "verify_mode": "local JWKS",
                "claims": {
                    "sub": claims.sub,
                    "aud": list(claims.aud),
                    "client_id": claims.client_id,
                    "scope": claims.scope,
                    "exp": claims.exp,
                },
                "docs_href": "https://docs.lumoauth.dev/oauth/resource-indicators",
            }
        ],
    }

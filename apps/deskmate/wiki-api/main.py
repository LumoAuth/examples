"""Northwind Labs Wiki API (Organization B).

Verifies access tokens issued by Organization B (after Deskmate redeems an
Organization A ID-JAG via RFC 7523 jwt-bearer) using `lumoauth.fastapi`.

Run locally:
    uvicorn main:app --reload --port 8001
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, Optional

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from lumoauth.fastapi import AccessTokenClaims, require_access_token

from articles import ARTICLES, get_article, search_articles

# Load the shared root `.env` first, then allow a local `wiki-api/.env` override.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv()

LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").strip().rstrip("/")
WIKI_ORG_ID = os.environ.get("WIKI_ORG_ID", "").strip()
WIKI_ISSUER = (
    os.environ.get("WIKI_ISSUER", "").strip().rstrip("/")
    or (f"{LUMOAUTH_URL}/orgs/{WIKI_ORG_ID}/api/v1" if WIKI_ORG_ID else "")
)
WIKI_RESOURCE_URI = os.environ.get("WIKI_RESOURCE_URI", "http://localhost:8001").strip().rstrip("/")

# Local JWT verifier for Organization B access tokens: checks signature against
# Organization B's JWKS, typ=at+jwt, iss, aud (= WIKI_RESOURCE_URI), exp/nbf,
# and requires the `wiki:read` scope.
_wiki_token_dep = (
    require_access_token(
        issuer=WIKI_ISSUER,
        resource=WIKI_RESOURCE_URI,
        scopes=["wiki:read"],
    )
    if WIKI_ISSUER
    else None
)


async def verify_wiki_token(request: Request) -> AccessTokenClaims:
    if _wiki_token_dep is None:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "service_unconfigured",
                "error_description": "Set WIKI_ORG_ID (or WIKI_ISSUER) in .env before starting the Wiki API.",
            },
        )
    return await _wiki_token_dep(request)


def serialize_caller(claims: AccessTokenClaims) -> Dict[str, Any]:
    """Extracts the verified Organization B identity and upstream Cross App Access `act` claim."""
    payload: Dict[str, Any] = {
        "sub": claims.sub,
        "iss": claims.iss,
        "aud": list(claims.aud),
        "client_id": claims.client_id,
        "scopes": list(claims.scopes),
        "is_delegated": claims.is_delegated,
        "actor": claims.actor,
        "act": claims.act,
        "iat": claims.iat,
        "exp": claims.exp,
    }
    email = claims.claims.get("email")
    if isinstance(email, str):
        payload["email"] = email
    return payload


app = FastAPI(
    title="Northwind Labs Wiki API (Organization B)",
    description="Protected internal wiki verifying LumoAuth Organization B access tokens.",
    version="1.0.0",
)


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "northwind-wiki-api",
        "configured": bool(WIKI_ISSUER),
        "org_id": WIKI_ORG_ID or None,
        "issuer": WIKI_ISSUER or None,
        "resource_uri": WIKI_RESOURCE_URI,
        "article_count": len(ARTICLES),
    }


@app.get("/whoami")
def whoami(claims: AccessTokenClaims = Depends(verify_wiki_token)) -> Dict[str, Any]:
    """Returns the verified Organization B subject and upstream Organization A actor claim."""
    return {"caller": serialize_caller(claims)}


@app.get("/articles")
def list_articles(
    q: Optional[str] = Query(default="", description="Search query across wiki policy articles."),
    claims: AccessTokenClaims = Depends(verify_wiki_token),
) -> Dict[str, Any]:
    matches = search_articles(q or "")
    return {
        "query": q or "",
        "count": len(matches),
        "articles": [article.to_dict() for article in matches],
        "caller": serialize_caller(claims),
    }


@app.get("/articles/{slug}")
def read_article(
    slug: str,
    claims: AccessTokenClaims = Depends(verify_wiki_token),
) -> Dict[str, Any]:
    article = get_article(slug)
    if article is None:
        raise HTTPException(status_code=404, detail={"error": "not_found", "slug": slug})
    return {
        "article": article.to_dict(),
        "caller": serialize_caller(claims),
    }


if __name__ == "__main__":
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.environ.get("WIKI_PORT", "8001")),
        reload=False,
    )

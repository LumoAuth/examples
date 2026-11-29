"""Forgeline Artifact Service (Python, FastAPI) — Hop 2 of the 3-service deploy chain.

Responsibilities:
  1. Protect POST /v1/artifacts with ``lumoauth.fastapi.require_access_token``
     expecting ``aud == ARTIFACT_SERVICE_RESOURCE`` and scope ``artifacts:publish``.
  2. Sign and publish a container image digest for the incoming build.
  3. Exchange the incoming token via RFC 8693 (POST /oauth/token with HTTP Basic
     client authentication) for ``DEPLOY_SERVICE_RESOURCE`` narrowed to
     ``deployments:write`` only, keeping the developer's ``sub``, then call
     deploy-service.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import random
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from lumoauth import AccessTokenClaims, AccessTokenVerifier, LumoAuth
from lumoauth.fastapi import parse_authorization, require_access_token


def _load_dotenv() -> None:
    """Load ../.env or .env for local runs without overriding existing env vars."""
    for candidate in (Path(".env"), Path("..") / ".env"):
        if not candidate.is_file():
            continue
        for raw_line in candidate.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            if key and not os.environ.get(key):
                os.environ[key] = value
        return


_load_dotenv()

BASE_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
ORG_ID = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
CLIENT_ID = os.environ.get("ARTIFACT_SERVICE_CLIENT_ID", "").strip()
CLIENT_SECRET = os.environ.get("ARTIFACT_SERVICE_CLIENT_SECRET", "").strip()

ARTIFACT_RESOURCE = os.environ.get(
    "ARTIFACT_SERVICE_RESOURCE", "https://artifacts.forgeline.example.com"
)
DEPLOY_RESOURCE = os.environ.get(
    "DEPLOY_SERVICE_RESOURCE", "https://deploy.forgeline.example.com"
)
DEPLOY_SERVICE_URL = os.environ.get(
    "DEPLOY_SERVICE_URL", "http://localhost:4103"
).rstrip("/")
MAX_RATE_LIMIT_ATTEMPTS = 5
TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange"
ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token"


def _missing_settings() -> List[Dict[str, str]]:
    slug = ORG_ID or "<org>"

    def portal(sub: str) -> str:
        return f"{BASE_URL}/orgs/{slug}/portal{sub}"

    missing: List[Dict[str, str]] = []
    checks = [
        ("LUMOAUTH_ORG_ID", ORG_ID, "Sandbox organization slug", ""),
        (
            "ARTIFACT_SERVICE_CLIENT_ID",
            CLIENT_ID,
            "Confidential Artifact Service application ID",
            "/applications",
        ),
        (
            "ARTIFACT_SERVICE_CLIENT_SECRET",
            CLIENT_SECRET,
            "Confidential Artifact Service client secret",
            "/applications",
        ),
    ]
    for name, value, hint, path in checks:
        if not value:
            missing.append({"name": name, "hint": hint, "portalUrl": portal(path)})
    return missing


_lumo_client: Optional[LumoAuth] = None
_token_dep: Optional[Any] = None


def _get_lumo() -> LumoAuth:
    global _lumo_client
    if _lumo_client is None:
        _lumo_client = LumoAuth(base_url=BASE_URL, org_id=ORG_ID)
    return _lumo_client


async def verify_artifact_token(request: Request) -> AccessTokenClaims:
    """FastAPI dependency wrapping lumoauth.fastapi.require_access_token."""
    missing = _missing_settings()
    if missing:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "ok": False,
                "error": "not_configured",
                "message": "artifact-service is missing required LumoAuth settings.",
                "missing": missing,
            },
        )
    global _token_dep
    if _token_dep is None:
        lumo = _get_lumo()
        verifier = AccessTokenVerifier(lumo.issuer, ARTIFACT_RESOURCE)
        _token_dep = require_access_token(
            resource=ARTIFACT_RESOURCE,
            verifier=verifier,
            scopes=["artifacts:publish"],
        )
    return await _token_dep(request)


class ArtifactRequest(BaseModel):
    build_id: str
    service: str = "checkout-api"
    ref: str = "main"
    environment: str = "staging"
    built_by: Optional[str] = None


app = FastAPI(title="Forgeline Artifact Service")


def _read_trace(request: Request) -> List[Dict[str, Any]]:
    raw = request.headers.get("x-forgeline-trace", "").strip()
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except json.JSONDecodeError:
        return []


async def _exchange_for_deploy_service(
    client: httpx.AsyncClient, issuer: str, subject_token: str
) -> Dict[str, Any]:
    """Exchange the artifact-service token for a deploy-service token (RFC 8693)."""
    for attempt in range(1, MAX_RATE_LIMIT_ATTEMPTS + 1):
        response = await client.post(
            f"{issuer}/oauth/token",
            auth=(CLIENT_ID, CLIENT_SECRET),
            data={
                "grant_type": TOKEN_EXCHANGE_GRANT,
                "subject_token": subject_token,
                "subject_token_type": ACCESS_TOKEN_TYPE,
                "resource": DEPLOY_RESOURCE,
                "scope": "deployments:write",
            },
            headers={"Accept": "application/json"},
        )
        if response.status_code == 200:
            body = response.json()
            if body.get("access_token"):
                return body
        if response.status_code == 429 and attempt < MAX_RATE_LIMIT_ATTEMPTS:
            retry_after = response.headers.get("retry-after", "")
            wait = (
                float(retry_after)
                if retry_after.isdigit() and int(retry_after) > 0
                else float(2 ** (attempt - 1))
            )
            await asyncio.sleep(wait + random.uniform(0.0, 0.4))
            continue
        raise RuntimeError(
            f"token exchange answered {response.status_code}: {response.text.strip()}"
        )
    raise RuntimeError("Rate-limit retries exhausted during token exchange.")


@app.get("/healthz")
@app.get("/config-check")
def health() -> Dict[str, Any]:
    missing = _missing_settings()
    return {
        "ok": True,
        "service": "artifact-service",
        "configured": len(missing) == 0,
        "missing": missing,
        "audience": ARTIFACT_RESOURCE,
        "deployServiceUrl": DEPLOY_SERVICE_URL,
        "deployServiceResource": DEPLOY_RESOURCE,
    }


@app.post("/v1/artifacts")
async def publish_artifact(
    payload: ArtifactRequest,
    request: Request,
    claims: AccessTokenClaims = Depends(verify_artifact_token),
) -> JSONResponse:
    trace = _read_trace(request)
    trace.append(
        {
            "hop": "hop-2 (build-service -> artifact-service)",
            "service": "artifact-service",
            "action": "Verified artifact-service audience token locally via JWKS (FastAPI)",
            "method": request.method,
            "url": str(request.url),
            "status": 200,
            "verify_mode": "local-jwks",
            "claims": {
                "sub": claims.sub,
                "aud": list(claims.aud),
                "client_id": claims.client_id,
                "scope": claims.scope,
                "exp": claims.exp,
            },
            "docs_href": "https://docs.lumoauth.dev/oauth/resource-indicators",
        }
    )

    digest_input = f"{payload.build_id}:{payload.service}:{payload.ref}:{claims.sub}"
    digest = "sha256:" + hashlib.sha256(digest_input.encode("utf-8")).hexdigest()
    image_ref = f"registry.northwind-labs.example.com/{payload.service}@{digest[:19]}"

    _, incoming_token = parse_authorization(request.headers.get("authorization"))
    if not incoming_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"ok": False, "error": "invalid_token"},
        )

    lumo = _get_lumo()
    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            exchanged = await _exchange_for_deploy_service(
                client, lumo.issuer, incoming_token
            )
        except Exception as exc:
            trace.append(
                {
                    "hop": "hop-3 (artifact-service -> lumoauth)",
                    "service": "artifact-service",
                    "action": "RFC 8693 token exchange for deploy-service failed",
                    "method": "POST",
                    "url": f"{lumo.issuer}/oauth/token",
                    "status": 502,
                    "note": str(exc),
                    "docs_href": "https://docs.lumoauth.dev/oauth/token#token-exchange-grant",
                }
            )
            return JSONResponse(
                status_code=status.HTTP_502_BAD_GATEWAY,
                content={
                    "ok": False,
                    "error": "token_exchange_failed",
                    "message": str(exc),
                    "how_this_works": trace,
                },
            )

        trace.append(
            {
                "hop": "hop-3 (artifact-service -> lumoauth)",
                "service": "artifact-service",
                "action": "Exchanged token for deploy-service (narrowed to deployments:write only)",
                "method": "POST",
                "url": f"{lumo.issuer}/oauth/token",
                "status": 200,
                "note": (
                    f"resource={DEPLOY_RESOURCE} "
                    f"scope={exchanged.get('scope', 'deployments:write')} "
                    f"issued_token_type={exchanged.get('issued_token_type', '')}"
                ),
                "docs_href": "https://docs.lumoauth.dev/oauth/token#token-exchange-grant",
            }
        )

        deploy_body = {
            "build_id": payload.build_id,
            "artifact_digest": digest,
            "image_ref": image_ref,
            "service": payload.service,
            "ref": payload.ref,
            "environment": payload.environment,
            "signed_by_subject": claims.sub,
        }

        try:
            upstream = await client.post(
                f"{DEPLOY_SERVICE_URL}/v1/deployments",
                json=deploy_body,
                headers={
                    "Authorization": f"Bearer {exchanged['access_token']}",
                    "Accept": "application/json",
                    "X-Forgeline-Trace": json.dumps(trace),
                },
            )
        except httpx.HTTPError as exc:
            return JSONResponse(
                status_code=status.HTTP_502_BAD_GATEWAY,
                content={
                    "ok": False,
                    "error": "deploy_service_unreachable",
                    "message": f"Could not reach deploy-service at {DEPLOY_SERVICE_URL}: {exc}",
                    "how_this_works": trace,
                },
            )

    try:
        upstream_json = upstream.json()
    except ValueError:
        upstream_json = {"ok": False, "message": upstream.text}

    return JSONResponse(status_code=upstream.status_code, content=upstream_json)

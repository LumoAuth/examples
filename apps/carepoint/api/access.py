"""Who is calling the Records API, from where, and with which permissions."""

from __future__ import annotations

import hmac
import ipaddress
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import Depends, HTTPException, Request
from lumoauth import LumoAuth
from lumoauth.errors import LumoAuthError
from lumoauth.fastapi import AccessTokenClaims, parse_authorization, require_access_token

log = logging.getLogger("uvicorn.error")


def _load_root_dotenv() -> None:
    """Loads ../.env when running locally with `npm run dev`."""
    env_path = Path(__file__).resolve().parent.parent / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_root_dotenv()

LUMOAUTH_URL = (os.environ.get("LUMOAUTH_URL") or "https://eu.app.lumoauth.dev").rstrip("/")
LUMOAUTH_ORG_ID = os.environ.get("LUMOAUTH_ORG_ID", "")
LUMOAUTH_CLIENT_ID = os.environ.get("LUMOAUTH_CLIENT_ID", "")
LUMOAUTH_API_KEY = os.environ.get("LUMOAUTH_API_KEY", "")
API_BASE = f"{LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/api/v1"
REGION = "EU" if LUMOAUTH_URL == "https://eu.app.lumoauth.dev" else "US"

PRIVACY_PERMISSION = "carepoint.privacy.manage"

# The portal and this API share this key. Only a caller that knows it may say
# which address the browser has.
PORTAL_KEY = os.environ.get("PORTAL_KEY", "")
CONFIGURED = bool(LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID and len(PORTAL_KEY) >= 32)
HOSPITAL_NETWORKS = [
    ipaddress.ip_network(entry.strip())
    for entry in (os.environ.get("HOSPITAL_NETWORKS") or "127.0.0.0/8,::1/128").split(",")
    if entry.strip()
]


def _token_dependency():
    """The token must be signed by the organization and issued to the portal."""
    if not CONFIGURED:

        async def _unconfigured() -> AccessTokenClaims:
            raise HTTPException(
                status_code=503,
                detail={
                    "error": "service_unconfigured",
                    "error_description": "Run `npm run seed`, fill in .env, and restart the Records API.",
                },
            )

        return _unconfigured
    issuer = LumoAuth(base_url=LUMOAUTH_URL, org_id=LUMOAUTH_ORG_ID).issuer
    # A token that was requested without `resource` names the application as its
    # audience, and LumoAuth's own API accepts it. This API needs both.
    return require_access_token(issuer=issuer, resource=LUMOAUTH_CLIENT_ID)


_verify_token = _token_dependency()


@dataclass(frozen=True)
class Caller:
    """One verified request: its token, its claims, and the network zone."""

    token: str
    claims: AccessTokenClaims
    network_zone: str

    @property
    def user_id(self) -> str:
        return str(self.claims.sub)

    @property
    def email(self) -> str:
        return str(self.claims.claims.get("email") or self.user_id)

    @property
    def name(self) -> str:
        return str(self.claims.claims.get("name") or self.email)

    @property
    def lumo(self) -> LumoAuth:
        """LumoAuth as this caller. An organization API key cannot ask ABAC questions."""
        return LumoAuth(
            base_url=LUMOAUTH_URL,
            org_id=LUMOAUTH_ORG_ID,
            token_provider=lambda: self.token,
        )

    def has_permission(self, permission: str) -> bool:
        try:
            return self.lumo.permissions.check(permission)
        except LumoAuthError as exc:
            raise lumo_unavailable(exc) from exc


def lumo_unavailable(exc: Exception) -> HTTPException:
    """Refuses the request when LumoAuth gave no decision. The reason goes to the log."""
    log.warning("LumoAuth request failed: %s", exc)
    return HTTPException(
        status_code=502,
        detail={
            "error": "lumoauth_unavailable",
            "error_description": "LumoAuth did not answer the access check, so Carepoint refused the request.",
        },
    )


def _network_zone(request: Request) -> str:
    """Compares the address of the browser with the networks of the hospital.

    LumoAuth sees the address of this API, not the one of the clinician, so the
    API sends the zone as an environment attribute. The value never comes from
    the browser. A clinician can only ask for a view from outside, which the
    walkthrough uses.
    """
    address = request.client.host if request.client else ""
    portal_key = request.headers.get("x-portal-key")
    if portal_key is not None:
        if not hmac.compare_digest(portal_key.encode(), PORTAL_KEY.encode()):
            return "external"
        address = request.headers.get("x-client-address", "")
    try:
        parsed = ipaddress.ip_address(address)
    except ValueError:
        return "external"
    if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped:
        parsed = parsed.ipv4_mapped
    if not any(parsed in network for network in HOSPITAL_NETWORKS):
        return "external"
    return "external" if request.headers.get("x-view-from-outside") == "1" else "hospital"


def current_caller(request: Request, claims: AccessTokenClaims = Depends(_verify_token)) -> Caller:
    _, token = parse_authorization(request.headers.get("authorization"))
    return Caller(token=token or "", claims=claims, network_zone=_network_zone(request))


def privacy_officer(caller: Caller = Depends(current_caller)) -> Caller:
    """The console uses the API key of the organization, so it checks the caller first."""
    if not caller.has_permission(PRIVACY_PERMISSION):
        raise HTTPException(
            status_code=403,
            detail={
                "error": "permission_required",
                "error_description": f"This page needs the permission `{PRIVACY_PERMISSION}`.",
            },
        )
    return caller


def can_manage_roster(caller: Caller) -> Dict[str, Optional[Any]]:
    """Storing attributes needs two permissions and a token with `abac:write`."""
    allowed = caller.has_permission("abac.manage") and caller.has_permission("users.edit")
    return {"allowed": allowed, "ready": allowed and "abac:write" in caller.claims.scopes}


def roster_manager(caller: Caller = Depends(current_caller)) -> Caller:
    state = can_manage_roster(caller)
    if not state["allowed"]:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "permission_required",
                "error_description": "Only an administrator who holds `abac.manage` and `users.edit` may change the roster.",
            },
        )
    if not state["ready"]:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "insufficient_scope",
                "error_description": "Sign in for roster changes first: the token needs the scope `abac:write`.",
            },
        )
    return caller

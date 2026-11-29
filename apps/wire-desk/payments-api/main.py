#!/usr/bin/env python3
"""Wire Desk Payments API — FastAPI resource server for Northwind Labs.

Protects wire transfers with four LumoAuth checks on every `POST /wires` call:
  1. Local `at+jwt` access-token verification (`require_access_token`) against
     the organization's JWKS, issuer, and Payments API resource URI.
  2. RFC 9449 DPoP proof verification (`require_dpop=True`) binding the token
     to the Wire Agent's private key (`cnf.jkt`, `htm`, `htu`, `ath`, `jti`).
  3. RFC 9396 `authorization_details` verification (via `X-LumoAuth-Jit-Token`
     verified with `verify_jit_token` + optional live `/oauth/introspect`, or
     `claims.authorization_details`) matching the exact amount, currency,
     vendor/recipient, and invoice of the wire payload.
  4. W3C `traceparent` propagation and an idempotent in-memory wire ledger,
     plus `GET /how-this-works` for inspecting recent decisions without exposing
     raw tokens or secrets.

Run locally:
    python3 payments-api/main.py
"""

from __future__ import annotations

import base64
import datetime as dt
import json
import os
import pathlib
import re
import threading
import uuid
from collections import deque
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Awaitable, Callable

import requests
import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from lumoauth.errors import LumoAuthTokenError
from lumoauth.fastapi import AccessTokenClaims, require_access_token
from lumoauth.verify import JitTokenClaims, verify_jit_token

APP_ROOT = pathlib.Path(__file__).resolve().parent.parent
PLACEHOLDERS = {
    "",
    "REPLACE_ME",
    "your-org-slug",
    "lmk_REPLACE_ME",
    "agt_REPLACE_ME",
    "mcp_REPLACE_ME",
}

TRACEPARENT_RE = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$")
ZERO_TRACE_ID = "0" * 32
ZERO_SPAN_ID = "0" * 16


def load_dotenv(env_path: pathlib.Path = APP_ROOT / ".env") -> bool:
    """Load KEY=VALUE lines from ../.env without overriding process env vars."""
    if not env_path.exists():
        return False
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if not os.environ.get(key):
            os.environ[key] = value
    return True


load_dotenv()


def is_configured(value: str | None) -> bool:
    return bool(value and value.strip() not in PLACEHOLDERS)


def base_url() -> str:
    return os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")


def org_id() -> str:
    return os.environ.get("LUMOAUTH_ORG_ID", "").strip()


def resource_uri() -> str:
    uri = (
        os.environ.get("PAYMENTS_API_RESOURCE_URI")
        or os.environ.get("PAYMENTS_API_URL")
        or "http://localhost:8001"
    )
    return uri.rstrip("/")


def issuer_uri() -> str:
    return f"{base_url()}/orgs/{org_id()}/api/v1"


def portal_url(segment: str = "") -> str:
    slug = org_id() if is_configured(org_id()) else "<org>"
    suffix = f"/{segment.lstrip('/')}" if segment else ""
    return f"{base_url()}/orgs/{slug}/portal{suffix}"


def configuration_issues() -> list[dict[str, str]]:
    """Return missing required settings with direct LumoAuth portal links."""
    issues: list[dict[str, str]] = []
    if not is_configured(org_id()):
        issues.append(
            {
                "variable": "LUMOAUTH_ORG_ID",
                "help": "Set your organization slug in .env.",
                "portalUrl": portal_url("onboarding"),
            }
        )
    return issues


def parse_traceparent(header_value: str | None) -> tuple[str | None, str | None]:
    """Validate a W3C traceparent header and return (traceparent, trace_id)."""
    if not header_value:
        return None, None
    candidate = header_value.strip().lower()
    match = TRACEPARENT_RE.match(candidate)
    if not match:
        return None, None
    trace_id, span_id = match.group(1), match.group(2)
    if trace_id == ZERO_TRACE_ID or span_id == ZERO_SPAN_ID:
        return None, None
    return candidate, trace_id


def normalize_vendor(value: str) -> str:
    return " ".join(value.strip().split())


def quantize_amount(value: Decimal | int | float | str) -> Decimal:
    try:
        dec = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("amount must be a valid decimal number") from exc
    if dec <= 0:
        raise ValueError("amount must be greater than zero")
    return dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class WireTransferRequest(BaseModel):
    vendor: str = Field(..., min_length=1, max_length=160, description="Supplier or recipient name.")
    amount: Decimal = Field(..., gt=0, description="Transfer amount (for example, 4500.00).")
    currency: str = Field(default="USD", min_length=3, max_length=3)
    invoice: str = Field(..., min_length=1, max_length=80, description="Supplier invoice reference.")
    memo: str | None = Field(default=None, max_length=240)

    @field_validator("vendor")
    @classmethod
    def _clean_vendor(cls, value: str) -> str:
        cleaned = normalize_vendor(value)
        if not cleaned:
            raise ValueError("vendor must not be blank")
        return cleaned

    @field_validator("currency")
    @classmethod
    def _clean_currency(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if not re.match(r"^[A-Z]{3}$", cleaned):
            raise ValueError("currency must be a 3-letter ISO code such as USD")
        return cleaned

    @field_validator("invoice")
    @classmethod
    def _clean_invoice(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or any(ch.isspace() for ch in cleaned):
            raise ValueError("invoice must be a non-empty identifier without spaces")
        return cleaned

    @property
    def amount_decimal(self) -> Decimal:
        return quantize_amount(self.amount)

    @property
    def amount_str(self) -> str:
        return f"{self.amount_decimal:.2f}"

    @property
    def fingerprint(self) -> tuple[str, str, str, str]:
        return (self.invoice, self.vendor.casefold(), self.currency, self.amount_str)


def build_required_authorization_detail(wire: WireTransferRequest) -> dict[str, Any]:
    """Build the canonical RFC 9396 authorization_details object for one wire.

    Uses only the RFC 9396 common fields accepted by LumoAuth JIT requests
    (`type`, `actions`, `identifier`, `locations`, `datatypes`) while binding
    the exact amount, currency, vendor/recipient, and invoice.
    """
    return {
        "type": "payment",
        "actions": ["transfer"],
        "identifier": f"wire:{wire.invoice}",
        "locations": [f"{resource_uri()}/wires"],
        "datatypes": [
            f"amount:{wire.currency}:{wire.amount_str}",
            f"recipient:{wire.vendor}",
            f"invoice:{wire.invoice}",
        ],
    }


def _location_matches(locations: Any, expected_wire_url: str) -> bool:
    if locations is None:
        return True
    if not isinstance(locations, list) or not locations:
        return False
    allowed = {str(loc).rstrip("/") for loc in locations}
    if "*" in allowed or expected_wire_url.rstrip("/") in allowed:
        return True
    return any(loc.endswith("/wires") for loc in allowed)


def matches_wire_authorization_detail(
    granted: dict[str, Any], wire: WireTransferRequest
) -> tuple[bool, str]:
    """Check that one granted RFC 9396 entry matches this wire's exact payload.

    Every wire requires an explicit match on:
      - `type` == `"payment"`
      - `"transfer"` in `actions`
      - `identifier` == `"wire:<invoice>"` (or `"<invoice>"`)
      - exact `amount` (with currency) and exact `vendor`/`recipient`
    """
    granted_type = str(granted.get("type") or "").strip().lower()
    if granted_type not in ("payment", "wire_transfer", "payment_initiation"):
        return False, f"approved type {granted_type!r} does not cover payment"

    actions = granted.get("actions")
    if not isinstance(actions, list) or "transfer" not in {str(a).lower() for a in actions}:
        return False, "approved actions do not include 'transfer'"

    granted_id = str(granted.get("identifier") or "").strip()
    if granted_id not in (f"wire:{wire.invoice}", wire.invoice):
        return False, f"approved identifier {granted_id!r} does not match invoice {wire.invoice!r}"

    if not _location_matches(granted.get("locations"), f"{resource_uri()}/wires"):
        return False, "approved locations do not include the Payments API /wires endpoint"

    # Primary LumoAuth JIT encoding: `datatypes` binds amount, recipient, and invoice.
    raw_datatypes = granted.get("datatypes")
    if isinstance(raw_datatypes, list) and raw_datatypes:
        amount_tag: str | None = None
        recipient_tag: str | None = None
        for item in raw_datatypes:
            if not isinstance(item, str):
                continue
            if item.startswith("amount:"):
                amount_tag = item[len("amount:") :]
            elif item.startswith("recipient:"):
                recipient_tag = item[len("recipient:") :]
            elif item.startswith("vendor:"):
                recipient_tag = item[len("vendor:") :]

        expected_amount_tag = f"{wire.currency}:{wire.amount_str}"
        if amount_tag != expected_amount_tag:
            return (
                False,
                f"approved amount {amount_tag!r} does not match wire amount {expected_amount_tag!r}",
            )
        if not recipient_tag or normalize_vendor(recipient_tag).casefold() != wire.vendor.casefold():
            return (
                False,
                f"approved recipient {recipient_tag!r} does not match vendor {wire.vendor!r}",
            )
        return True, "matched type, transfer action, invoice identifier, exact amount, and recipient"

    # Secondary RFC 9396 form: explicit `amount` and `vendor`/`recipient` members.
    raw_amount = granted.get("amount")
    raw_recipient = granted.get("recipient") or granted.get("vendor")
    if raw_amount is not None and isinstance(raw_recipient, str) and raw_recipient.strip():
        try:
            approved_amount = quantize_amount(raw_amount)
        except ValueError:
            return False, "approved amount is not a valid number"
        approved_currency = str(granted.get("currency") or wire.currency).strip().upper()
        if approved_amount != wire.amount_decimal or approved_currency != wire.currency:
            return (
                False,
                f"approved amount {approved_currency} {approved_amount:.2f} "
                f"does not match {wire.currency} {wire.amount_str}",
            )
        if normalize_vendor(raw_recipient).casefold() != wire.vendor.casefold():
            return (
                False,
                f"approved recipient {raw_recipient!r} does not match vendor {wire.vendor!r}",
            )
        return True, "matched explicit RFC 9396 amount and recipient claims"

    return False, "authorization_details does not bind both exact amount and recipient"


def introspect_jit_token(
    jit_token: str, *, traceparent: str | None = None
) -> dict[str, Any] | None:
    """Optionally introspect the JIT token at LumoAuth for live revocation checks."""
    if os.environ.get("INTROSPECT_JIT_TOKENS", "true").strip().lower() == "false":
        return None
    client_id = os.environ.get("PAYMENTS_API_CLIENT_ID", "").strip()
    client_secret = os.environ.get("PAYMENTS_API_CLIENT_SECRET", "").strip()
    if not is_configured(client_id) or not is_configured(client_secret):
        return None

    headers: dict[str, str] = {"Accept": "application/json"}
    if traceparent:
        headers["traceparent"] = traceparent

    resp = requests.post(
        f"{issuer_uri()}/oauth/introspect",
        auth=(client_id, client_secret),
        data={"token": jit_token},
        headers=headers,
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()


def redact_access_claims(claims: AccessTokenClaims) -> dict[str, Any]:
    """Return safe, decoded token fields for /how-this-works (never raw tokens)."""
    return {
        "header": {
            "alg": claims.header.get("alg"),
            "typ": claims.header.get("typ"),
            "kid": claims.header.get("kid"),
        },
        "claims": {
            "iss": claims.iss,
            "sub": claims.sub,
            "aud": list(claims.aud),
            "agent_id": claims.agent_id,
            "is_agent": claims.is_agent,
            "scopes": list(claims.scopes),
            "capabilities": list(claims.capabilities),
            "dpop_thumbprint": claims.dpop_thumbprint,
            "exp": claims.exp,
            "jti": claims.jti,
        },
    }


def redact_jit_claims(jit_claims: JitTokenClaims) -> dict[str, Any]:
    return {
        "subject": jit_claims.subject,
        "agent_id": jit_claims.agent_id,
        "task_id": jit_claims.task_id,
        "request_id": jit_claims.request_id,
        "jti": jit_claims.jti,
        "exp": jit_claims.exp,
        "authorization_details": list(jit_claims.authorization_details),
    }


# ── In-memory wire ledger and "How this works" inspection ring buffer ────────

_state_lock = threading.Lock()
_wires_by_idempotency_key: dict[str, tuple[tuple[str, str, str, str], dict[str, Any]]] = {}
_wires_ledger: list[dict[str, Any]] = []
_inspection_events: deque[dict[str, Any]] = deque(maxlen=40)


def record_inspection_event(event: dict[str, Any]) -> None:
    event_with_ts = {
        "timestamp": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        **event,
    }
    with _state_lock:
        _inspection_events.appendleft(event_with_ts)


# ── Lazy LumoAuth FastAPI access-token + DPoP verifier ───────────────────────

_verifier_lock = threading.Lock()
_cached_auth_dep: Callable[[Request], Awaitable[AccessTokenClaims]] | None = None
_cached_config_key: tuple[str, str] | None = None


def _public_request_url(request: Request) -> str:
    public_origin = os.environ.get("PAYMENTS_API_PUBLIC_URL", "").strip().rstrip("/")
    if public_origin:
        path = request.url.path or "/"
        return f"{public_origin}{path}"
    return str(request.url)


def _get_auth_dependency() -> Callable[[Request], Awaitable[AccessTokenClaims]]:
    global _cached_auth_dep, _cached_config_key
    key = (issuer_uri(), resource_uri())
    with _verifier_lock:
        if _cached_auth_dep is None or _cached_config_key != key:
            _cached_auth_dep = require_access_token(
                issuer=key[0],
                resource=key[1],
                require_dpop=True,
                request_url=_public_request_url,
            )
            _cached_config_key = key
        return _cached_auth_dep


async def require_dpop_agent_token(request: Request) -> AccessTokenClaims:
    """Verify the DPoP-bound `at+jwt` access token via `lumoauth.fastapi`."""
    issues = configuration_issues()
    if issues:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": "not_configured",
                "error_description": "Payments API is missing required LumoAuth settings.",
                "missing": issues,
            },
        )
    dep = _get_auth_dependency()
    _, trace_id = parse_traceparent(request.headers.get("traceparent"))
    try:
        return await dep(request)
    except HTTPException as exc:
        record_inspection_event(
            {
                "id": f"evt_{uuid.uuid4().hex[:10]}",
                "step": "verify-dpop-access-token",
                "title": "Payments API rejected an unauthenticated or non-DPoP request",
                "state": "failed",
                "request": {"method": request.method, "url": str(request.url.path)},
                "status": exc.status_code,
                "trace_id": trace_id,
                "error": exc.detail,
                "docsHref": "https://docs.lumoauth.dev/oauth/security",
            }
        )
        raise


app = FastAPI(
    title="Northwind Labs Payments API (Wire Desk)",
    description=(
        "FastAPI resource server requiring DPoP-bound LumoAuth access tokens and "
        "exact RFC 9396 authorization_details before sending supplier wires."
    ),
    version="1.0.0",
)


@app.middleware("http")
async def traceparent_middleware(request: Request, call_next: Callable[..., Any]):
    traceparent, trace_id = parse_traceparent(request.headers.get("traceparent"))
    request.state.traceparent = traceparent
    request.state.trace_id = trace_id
    response = await call_next(request)
    if traceparent:
        response.headers["traceparent"] = traceparent
    if trace_id:
        response.headers["X-Trace-Id"] = trace_id
    return response


@app.get("/health")
def health() -> dict[str, Any]:
    issues = configuration_issues()
    with _state_lock:
        wire_count = len(_wires_ledger)
    return {
        "status": "ok" if not issues else "needs_configuration",
        "service": "wire-desk-payments-api",
        "configured": len(issues) == 0,
        "missing": issues,
        "resource": resource_uri(),
        "issuer": issuer_uri() if is_configured(org_id()) else None,
        "require_dpop": True,
        "jit_introspection_enabled": is_configured(os.environ.get("PAYMENTS_API_CLIENT_ID"))
        and is_configured(os.environ.get("PAYMENTS_API_CLIENT_SECRET")),
        "wires_sent": wire_count,
    }


@app.get("/how-this-works")
def how_this_works() -> dict[str, Any]:
    """Inspection endpoint modeled on LumoAuth's HowThisWorks flow steps.

    Returns configuration readiness, the security checks enforced on `POST /wires`,
    decoded (non-secret) token claims from recent requests, and verified docs links.
    """
    issues = configuration_issues()
    with _state_lock:
        events = list(_inspection_events)
        ledger = list(_wires_ledger)

    return {
        "title": "How this works — Wire Desk Payments API",
        "configured": len(issues) == 0,
        "missing": issues,
        "resource": resource_uri(),
        "issuer": issuer_uri() if is_configured(org_id()) else None,
        "controls": [
            {
                "id": "dpop-access-token",
                "title": "Verify the agent's DPoP-bound at+jwt access token",
                "detail": (
                    "`require_access_token(..., require_dpop=True)` checks the JWKS signature, "
                    "`iss`, `aud` (= Payments API resource URI), `exp`, `cnf.jkt`, `htm`, `htu`, "
                    "`ath`, and single-use DPoP proof `jti`."
                ),
                "docsHref": "https://docs.lumoauth.dev/oauth/security",
            },
            {
                "id": "rar-approval",
                "title": "Verify RFC 9396 authorization_details against exact wire amount and vendor",
                "detail": (
                    "Verifies `X-LumoAuth-Jit-Token` with `verify_jit_token(..., caller=claims)` "
                    "(plus live `/oauth/introspect` when configured) and requires an exact match "
                    "on `type: payment`, action `transfer`, invoice identifier, amount, currency, "
                    "and vendor/recipient."
                ),
                "docsHref": "https://docs.lumoauth.dev/agents/jit",
            },
            {
                "id": "trace-correlation",
                "title": "Propagate W3C traceparent across agent, LumoAuth, and Payments API",
                "detail": (
                    "Echoes `traceparent` / `X-Trace-Id`, forwards it to `/oauth/introspect`, "
                    "and records the 32-hex `trace_id` on every wire in the ledger."
                ),
                "docsHref": "https://docs.lumoauth.dev/agents/tracing",
            },
            {
                "id": "idempotency",
                "title": "Prevent duplicate transfers with Idempotency-Key",
                "detail": (
                    "Replaying a wire with the same `Idempotency-Key` and identical payload returns "
                    "the existing wire record; reusing the key for a different amount or vendor returns 409."
                ),
                "docsHref": "https://docs.lumoauth.dev/agents/push-approval",
            },
        ],
        "portalLinks": {
            "agents": portal_url("agents"),
            "resources": portal_url("mcp-servers"),
            "approvals": portal_url("approvals"),
            "auditLogs": portal_url("audit-logs"),
        },
        "recentEvents": events,
        "ledger": ledger,
    }


@app.get("/wires")
def list_wires(
    claims: AccessTokenClaims = Depends(require_dpop_agent_token),
) -> dict[str, Any]:
    with _state_lock:
        wires = list(_wires_ledger)
    return {
        "caller": claims.agent_id or claims.sub,
        "dpop_thumbprint": claims.dpop_thumbprint,
        "wires": wires,
    }


@app.post("/wires", status_code=status.HTTP_201_CREATED)
def send_wire(
    wire: WireTransferRequest,
    request: Request,
    claims: AccessTokenClaims = Depends(require_dpop_agent_token),
    jit_token: str | None = Header(default=None, alias="X-LumoAuth-Jit-Token"),
    approval_handle: str | None = Header(default=None, alias="X-Approval-Token"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    traceparent: str | None = getattr(request.state, "traceparent", None)
    trace_id: str | None = getattr(request.state, "trace_id", None)
    needed = build_required_authorization_detail(wire)

    granted_details: list[dict[str, Any]] = []
    jit_summary: dict[str, Any] | None = None
    introspected_active: bool | None = None

    if jit_token:
        try:
            verified_jit = verify_jit_token(
                jit_token,
                issuer=issuer_uri(),
                org_id=org_id(),
                caller=claims,
            )
        except LumoAuthTokenError as exc:
            record_inspection_event(
                {
                    "id": f"evt_{uuid.uuid4().hex[:10]}",
                    "step": "verify-jit-token",
                    "title": f"Refused wire {wire.invoice}: invalid JIT approval token",
                    "state": "failed",
                    "request": {"method": "POST", "url": "/wires"},
                    "status": 401,
                    "trace_id": trace_id,
                    "accessToken": redact_access_claims(claims),
                    "error": f"{exc.code}: {exc.message}",
                    "docsHref": "https://docs.lumoauth.dev/agents/jit",
                }
            )
            return JSONResponse(
                status_code=status.HTTP_401_UNAUTHORIZED,
                content={
                    "error": "invalid_token",
                    "code": exc.code,
                    "error_description": exc.message,
                    "trace_id": trace_id,
                },
                headers={"WWW-Authenticate": 'DPoP error="invalid_token"'},
            )

        # Optional live revocation check: catches tokens revoked when a task completes or suspends.
        try:
            introspected = introspect_jit_token(jit_token, traceparent=traceparent)
        except requests.RequestException as exc:
            return JSONResponse(
                status_code=status.HTTP_502_BAD_GATEWAY,
                content={
                    "error": "introspection_unavailable",
                    "error_description": f"Could not verify JIT token status with LumoAuth: {exc}",
                    "trace_id": trace_id,
                },
            )

        if introspected is not None:
            introspected_active = bool(introspected.get("active") and introspected.get("jit") is True)
            if not introspected_active:
                record_inspection_event(
                    {
                        "id": f"evt_{uuid.uuid4().hex[:10]}",
                        "step": "introspect-jit-token",
                        "title": f"Refused wire {wire.invoice}: JIT token is no longer active",
                        "state": "failed",
                        "request": {"method": "POST", "url": "/wires"},
                        "status": 401,
                        "trace_id": trace_id,
                        "accessToken": redact_access_claims(claims),
                        "jitToken": redact_jit_claims(verified_jit),
                        "error": "Token introspection returned active=false (revoked or task completed).",
                        "docsHref": "https://docs.lumoauth.dev/oauth/introspect",
                    }
                )
                return JSONResponse(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    content={
                        "error": "invalid_token",
                        "error_description": "The JIT approval token has been revoked or expired.",
                        "trace_id": trace_id,
                    },
                    headers={"WWW-Authenticate": 'DPoP error="invalid_token"'},
                )

        jit_summary = redact_jit_claims(verified_jit)
        granted_details = list(verified_jit.authorization_details)
    else:
        granted_details = list(claims.authorization_details)

    matched_entry: dict[str, Any] | None = None
    mismatch_reasons: list[str] = []
    for entry in granted_details:
        ok, reason = matches_wire_authorization_detail(entry, wire)
        if ok:
            matched_entry = entry
            break
        mismatch_reasons.append(reason)

    if matched_entry is None:
        reason_text = (
            mismatch_reasons[0]
            if mismatch_reasons
            else (
                f"No RFC 9396 approval covers {wire.currency} {wire.amount_str} "
                f"to {wire.vendor} (invoice {wire.invoice})."
            )
        )
        encoded_hint = base64.b64encode(
            json.dumps(needed, separators=(",", ":")).encode("utf-8")
        ).decode("ascii")
        record_inspection_event(
            {
                "id": f"evt_{uuid.uuid4().hex[:10]}",
                "step": "verify-authorization-details",
                "title": f"Refused wire {wire.invoice}: missing or mismatched RFC 9396 approval",
                "state": "failed",
                "request": {"method": "POST", "url": "/wires"},
                "status": 403,
                "trace_id": trace_id,
                "accessToken": redact_access_claims(claims),
                "jitToken": jit_summary,
                "wire": {
                    "invoice": wire.invoice,
                    "vendor": wire.vendor,
                    "amount": wire.amount_str,
                    "currency": wire.currency,
                },
                "requiredAuthorizationDetails": needed,
                "error": reason_text,
                "docsHref": "https://docs.lumoauth.dev/agents/jit",
            }
        )
        return JSONResponse(
            status_code=status.HTTP_403_FORBIDDEN,
            content={
                "error": "insufficient_authorization_details",
                "error_description": reason_text,
                "authorization_details_hint": needed,
                "trace_id": trace_id,
            },
            headers={
                "WWW-Authenticate": 'DPoP error="insufficient_authorization_details"',
                "Insufficient-Authorization-Details": encoded_hint,
            },
        )

    # Idempotency check: same key + same payload replays safely; different payload -> 409.
    effective_key = (idempotency_key or f"wire:{wire.invoice}").strip()
    with _state_lock:
        existing = _wires_by_idempotency_key.get(effective_key)
        if existing is not None:
            saved_fingerprint, saved_record = existing
            if saved_fingerprint != wire.fingerprint:
                return JSONResponse(
                    status_code=status.HTTP_409_CONFLICT,
                    content={
                        "error": "idempotency_conflict",
                        "error_description": (
                            f"Idempotency-Key {effective_key!r} was already used for a different wire."
                        ),
                        "trace_id": trace_id,
                    },
                )
            replay_payload = {**saved_record, "idempotent_replay": True}
            return JSONResponse(status_code=status.HTTP_200_OK, content=replay_payload)

        wire_record = {
            "wire_id": f"wir_{uuid.uuid4().hex[:12]}",
            "status": "sent",
            "invoice": wire.invoice,
            "vendor": wire.vendor,
            "amount": wire.amount_str,
            "currency": wire.currency,
            "memo": wire.memo,
            "idempotency_key": effective_key,
            "idempotent_replay": False,
            "executed_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "agent_id": claims.agent_id or claims.sub,
            "dpop_thumbprint": claims.dpop_thumbprint,
            "jit_request_id": jit_summary.get("request_id") if jit_summary else None,
            "jit_task_id": jit_summary.get("task_id") if jit_summary else None,
            "approval_handle_present": bool(approval_handle),
            "jit_introspected": introspected_active,
            "trace_id": trace_id,
            "matched_authorization_detail": matched_entry,
        }
        _wires_by_idempotency_key[effective_key] = (wire.fingerprint, wire_record)
        _wires_ledger.append(wire_record)

    record_inspection_event(
        {
            "id": f"evt_{uuid.uuid4().hex[:10]}",
            "step": "send-wire",
            "title": (
                f"Sent {wire.currency} {wire.amount_str} wire to {wire.vendor} "
                f"(invoice {wire.invoice})"
            ),
            "state": "done",
            "request": {"method": "POST", "url": "/wires"},
            "status": 201,
            "trace_id": trace_id,
            "accessToken": redact_access_claims(claims),
            "jitToken": jit_summary,
            "matchedAuthorizationDetail": matched_entry,
            "wireId": wire_record["wire_id"],
            "jitIntrospected": introspected_active,
            "docsHref": "https://docs.lumoauth.dev/agents/push-approval",
        }
    )

    return JSONResponse(status_code=status.HTTP_201_CREATED, content=wire_record)


if __name__ == "__main__":
    port = int(os.environ.get("PAYMENTS_API_PORT", os.environ.get("PORT", "8001")))
    host = os.environ.get("HOST", "0.0.0.0")
    print(f"Wire Desk Payments API listening on http://{host}:{port}", flush=True)
    uvicorn.run(app, host=host, port=port, log_level="info")

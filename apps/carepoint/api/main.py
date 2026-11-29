"""Carepoint Clinical Records API (FastAPI + lumoauth[fastapi,verify]).

Enforces LumoAuth attribute-based access control (ABAC) on every clinical
record read and write, verifies RFC 9470 MFA step-up before granting a 1-hour
audited break-glass override, drafts plain-language ABAC policies for officer
review, and serves GDPR Data Subject Request export and erasure endpoints.
"""

from __future__ import annotations

import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from lumoauth import LumoAuth
from lumoauth.errors import LumoAuthError
from lumoauth.fastapi import AccessTokenClaims, parse_authorization, require_access_token
from pydantic import BaseModel, Field

from abac import (
    BREAK_GLASS_GRANTS,
    BREAK_GLASS_TTL_SECONDS,
    BreakGlassGrant,
    active_break_glass_for,
    apply_policy_to_lumoauth,
    build_environment_context,
    check_step_up_authentication,
    draft_policy_from_plain_language,
    evaluate_record_access,
    forward_break_glass_to_siem,
    list_break_glass_grants,
    lumo_client_for_token,
    notify_privacy_officer_webhook,
)
from gdpr import (
    DSR_REQUESTS,
    PATIENT_RECORDS,
    build_gdpr_export,
    execute_gdpr_erasure,
)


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
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_load_root_dotenv()

LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://eu.app.lumoauth.dev").rstrip("/")
LUMOAUTH_ORG_ID = os.environ.get("LUMOAUTH_ORG_ID", "")
LUMOAUTH_API_KEY = os.environ.get("LUMOAUTH_API_KEY", "")
RECORDS_API_AUDIENCE = (
    os.environ.get("RECORDS_API_RESOURCE")
    or os.environ.get("LUMOAUTH_CLIENT_ID")
    or os.environ.get("NEXT_PUBLIC_LUMOAUTH_CLIENT_ID")
    or ""
)
STEP_UP_MAX_AGE = int(os.environ.get("STEP_UP_MAX_AGE", "300"))
DEFAULT_NETWORK_ZONE = os.environ.get("DEFAULT_NETWORK_ZONE", "hospital")
APP_URL = os.environ.get("APP_URL", "http://localhost:3000").rstrip("/")

app = FastAPI(
    title="Carepoint Clinical Records API",
    description="ABAC clinical records enforcement, RFC 9470 break-glass step-up, and GDPR DSR endpoints.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[APP_URL, "http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _build_token_dependency():
    """Creates the `require_access_token` verifier when LumoAuth config is present."""
    if not LUMOAUTH_ORG_ID or not RECORDS_API_AUDIENCE:
        async def _unconfigured() -> AccessTokenClaims:
            raise HTTPException(
                status_code=503,
                detail={
                    "error": "service_unconfigured",
                    "error_description": (
                        "Set LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID in .env (run `npm run seed`) "
                        "and restart the Records API."
                    ),
                },
            )

        return _unconfigured

    issuer = LumoAuth(base_url=LUMOAUTH_URL, org_id=LUMOAUTH_ORG_ID).issuer
    return require_access_token(issuer=issuer, resource=RECORDS_API_AUDIENCE)


verify_token = _build_token_dependency()


def _bearer_from_request(request: Request) -> str:
    _, raw_token = parse_authorization(request.headers.get("authorization"))
    if not raw_token:
        raise HTTPException(status_code=401, detail={"error": "missing_bearer_token"})
    return raw_token


def _network_zone(header_zone: Optional[str], query_zone: Optional[str]) -> str:
    candidate = query_zone or header_zone or DEFAULT_NETWORK_ZONE
    return candidate.strip().lower() if candidate else DEFAULT_NETWORK_ZONE


class NoteCreateRequest(BaseModel):
    body: str = Field(..., min_length=3, max_length=2000)


class BreakGlassRequest(BaseModel):
    reason: str = Field(..., min_length=12, max_length=500)
    urgency: str = Field(default="critical_clinical_emergency")


class ShiftUpdateRequest(BaseModel):
    on_shift: bool
    user_id: Optional[str] = None
    care_team: Optional[str] = None
    department: Optional[str] = None


class PolicyProposalRequest(BaseModel):
    prompt: str = Field(..., min_length=10, max_length=1000)


class PolicyApplyRequest(BaseModel):
    policy: Dict[str, Any]


class ErasureRequest(BaseModel):
    reason: str = Field(default="Patient Art. 17 erasure request verified by privacy officer")


@app.get("/healthz")
def healthz() -> Dict[str, Any]:
    region = "EU" if "eu.app.lumoauth.dev" in LUMOAUTH_URL else "US"
    configured = bool(LUMOAUTH_ORG_ID and RECORDS_API_AUDIENCE)
    return {
        "status": "ok",
        "service": "carepoint-records-api",
        "configured": configured,
        "region": region,
        "lumoauth_url": LUMOAUTH_URL,
        "org_id": LUMOAUTH_ORG_ID or None,
        "audience": RECORDS_API_AUDIENCE or None,
        "step_up_max_age": STEP_UP_MAX_AGE,
    }


@app.get("/api/me")
def get_me(
    request: Request,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    raw_token = _bearer_from_request(request)
    client = lumo_client_for_token(raw_token)
    abac_profile: Dict[str, Any] = {}
    abac_error: Optional[str] = None
    try:
        abac_profile = client.abac.get_my_attributes()
    except LumoAuthError as exc:
        abac_error = str(exc)

    _, _, step_up = check_step_up_authentication(claims, STEP_UP_MAX_AGE)
    active_grants = [
        g.to_dict() for g in BREAK_GLASS_GRANTS if g.user_id == claims.sub and g.is_active()
    ]
    return {
        "user_id": claims.sub,
        "email": claims.claims.get("email"),
        "name": claims.claims.get("name"),
        "scopes": list(claims.scopes),
        "aud": list(claims.aud),
        "iss": claims.iss,
        "step_up": step_up,
        "attributes": abac_profile.get("attributes", {}),
        "abac_error": abac_error,
        "active_break_glass_grants": active_grants,
    }


@app.post("/api/attributes/bootstrap")
def bootstrap_clinical_attributes(
    request: Request,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Stores initial ABAC user and resource attributes via the signed-in
    administrator's Bearer token (`abac:write`). LumoAuth keeps these routes
    user-token-only so attribute writes are tied to an authenticated admin.
    """
    raw_token = _bearer_from_request(request)
    client = lumo_client_for_token(raw_token)

    clinicians = [
        (
            os.environ.get("CLINICIAN_ELENA_USER_ID", ""),
            {
                "department": "cardiology",
                "care_team": "cardiology-ward-a",
                "on_shift": True,
                "clearance": "attending",
                "break_glass_eligible": True,
            },
        ),
        (
            os.environ.get("CLINICIAN_MARCUS_USER_ID", ""),
            {
                "department": "cardiology",
                "care_team": "cardiology-ward-a",
                "on_shift": False,
                "clearance": "attending",
                "break_glass_eligible": True,
            },
        ),
        (
            os.environ.get("PRIVACY_OFFICER_USER_ID", ""),
            {
                "department": "privacy",
                "care_team": "privacy-office",
                "on_shift": True,
                "clearance": "privacy_officer",
                "break_glass_eligible": False,
            },
        ),
    ]

    # Also set cardiology attending attributes on the currently signed-in admin
    # so the walkthrough works right away even when signed in as the org owner.
    clinicians.append(
        (
            claims.sub,
            {
                "department": "cardiology",
                "care_team": "cardiology-ward-a",
                "on_shift": True,
                "clearance": "attending",
                "break_glass_eligible": True,
            },
        )
    )

    updated_users = 0
    errors: List[str] = []
    seen_users = set()
    for user_id, attrs in clinicians:
        if not user_id or user_id in seen_users:
            continue
        seen_users.add(user_id)
        try:
            for slug, val in attrs.items():
                client.abac.set_user_attribute(user_id, slug, val)
            updated_users += 1
        except LumoAuthError as exc:
            errors.append(f"user {user_id}: {exc}")

    updated_records = 0
    for record_id, record in PATIENT_RECORDS.items():
        try:
            for slug, val in record["attributes"].items():
                client.abac.set_resource_attribute("patient_record", record_id, slug, val)
            updated_records += 1
        except LumoAuthError as exc:
            errors.append(f"record {record_id}: {exc}")

    return {
        "updated_users": updated_users,
        "updated_records": updated_records,
        "errors": errors,
    }


@app.post("/api/attributes/shift")
def update_clinician_shift(
    payload: ShiftUpdateRequest,
    request: Request,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Updates `user.on_shift` (and optionally `care_team`/`department`) in LumoAuth
    ABAC so the walkthrough can test immediate denial when a shift ends.
    """
    raw_token = _bearer_from_request(request)
    client = lumo_client_for_token(raw_token)
    target_user_id = payload.user_id or claims.sub

    try:
        client.abac.set_user_attribute(target_user_id, "on_shift", payload.on_shift)
        if payload.care_team is not None:
            client.abac.set_user_attribute(target_user_id, "care_team", payload.care_team)
        if payload.department is not None:
            client.abac.set_user_attribute(target_user_id, "department", payload.department)
    except LumoAuthError as exc:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "attribute_update_refused",
                "error_description": str(exc),
                "hint": "Updating user attributes requires a full organization administrator token with scope `abac:write`.",
            },
        ) from exc

    return {
        "user_id": target_user_id,
        "on_shift": payload.on_shift,
        "care_team": payload.care_team,
        "department": payload.department,
    }


@app.get("/api/records")
def list_records(
    request: Request,
    network_zone: Optional[str] = Query(default=None),
    x_network_zone: Optional[str] = Header(default=None),
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Lists clinical record summaries alongside a live bulk ABAC evaluation
    (`POST /orgs/{orgId}/api/v1/abac/check-bulk`).
    """
    raw_token = _bearer_from_request(request)
    zone = _network_zone(x_network_zone, network_zone)
    client = lumo_client_for_token(raw_token)

    checks = [
        {"resource_type": "patient_record", "resource_id": rec_id, "action": "read"}
        for rec_id in PATIENT_RECORDS
    ]
    env = build_environment_context(network_zone=zone, break_glass_active=False)

    bulk_map: Dict[str, Dict[str, Any]] = {}
    bulk_error: Optional[str] = None
    try:
        bulk = client.abac.check_bulk(checks, environment=env)
        for item in bulk.get("results", []):
            rid = item.get("resourceId")
            if rid:
                bulk_map[rid] = item
    except LumoAuthError as exc:
        bulk_error = str(exc)

    summaries: List[Dict[str, Any]] = []
    for rec_id, rec in PATIENT_RECORDS.items():
        grant = active_break_glass_for(claims.sub, rec_id)
        decision = bulk_map.get(rec_id, {"allowed": False, "reason": bulk_error or "Not evaluated"})
        summaries.append(
            {
                "id": rec["id"],
                "mrn": rec["mrn"],
                "patient_name": rec["patient_name"],
                "ward": rec["ward"],
                "attributes": rec["attributes"],
                "gdpr_erased": rec["gdpr_erased"],
                "routine_allowed": bool(decision.get("allowed", False)),
                "routine_reason": decision.get("reason", ""),
                "break_glass_grant": grant.to_dict() if grant else None,
            }
        )

    return {
        "network_zone": zone,
        "records": summaries,
        "bulk_error": bulk_error,
    }


@app.get("/api/records/{record_id}")
def read_record(
    record_id: str,
    request: Request,
    network_zone: Optional[str] = Query(default=None),
    x_network_zone: Optional[str] = Header(default=None),
    claims: AccessTokenClaims = Depends(verify_token),
):
    """Reads a single patient record after evaluating LumoAuth ABAC policies
    with live user, resource, and environment attributes.
    """
    record = PATIENT_RECORDS.get(record_id)
    if not record:
        raise HTTPException(status_code=404, detail={"error": "record_not_found"})

    raw_token = _bearer_from_request(request)
    zone = _network_zone(x_network_zone, network_zone)
    active_grant = active_break_glass_for(claims.sub, record_id)

    try:
        evaluation = evaluate_record_access(
            token=raw_token,
            record_id=record_id,
            record_attributes=record["attributes"],
            action="read",
            network_zone=zone,
            break_glass_active=active_grant is not None,
        )
    except LumoAuthError as exc:
        raise HTTPException(
            status_code=502,
            detail={"error": "abac_check_failed", "error_description": str(exc)},
        ) from exc

    if not evaluation["allowed"]:
        return JSONResponse(
            status_code=403,
            content={
                "error": "abac_access_denied",
                "record_summary": {
                    "id": record["id"],
                    "mrn": record["mrn"],
                    "patient_name": record["patient_name"],
                    "ward": record["ward"],
                    "attributes": record["attributes"],
                },
                "decision": evaluation,
            },
        )

    return {
        "record": record,
        "decision": evaluation,
        "break_glass_grant": active_grant.to_dict() if active_grant else None,
    }


@app.post("/api/records/{record_id}/notes", status_code=201)
def add_clinical_note(
    record_id: str,
    payload: NoteCreateRequest,
    request: Request,
    network_zone: Optional[str] = Query(default=None),
    x_network_zone: Optional[str] = Header(default=None),
    claims: AccessTokenClaims = Depends(verify_token),
):
    """Appends a clinical note after checking ABAC `action="write"`.
    Break-glass grants only allow `read`, so writes always require routine ABAC.
    """
    record = PATIENT_RECORDS.get(record_id)
    if not record:
        raise HTTPException(status_code=404, detail={"error": "record_not_found"})

    raw_token = _bearer_from_request(request)
    zone = _network_zone(x_network_zone, network_zone)

    try:
        evaluation = evaluate_record_access(
            token=raw_token,
            record_id=record_id,
            record_attributes=record["attributes"],
            action="write",
            network_zone=zone,
            break_glass_active=False,
        )
    except LumoAuthError as exc:
        raise HTTPException(
            status_code=502,
            detail={"error": "abac_check_failed", "error_description": str(exc)},
        ) from exc

    if not evaluation["allowed"]:
        return JSONResponse(
            status_code=403,
            content={
                "error": "abac_write_denied",
                "decision": evaluation,
            },
        )

    author = str(claims.claims.get("name") or claims.claims.get("email") or claims.sub)
    note = {
        "id": f"note-{uuid.uuid4().hex[:8]}",
        "author": author,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "body": payload.body.strip(),
    }
    record["notes"].insert(0, note)
    return {"note": note, "decision": evaluation}


@app.post("/api/records/{record_id}/break-glass")
async def invoke_break_glass(
    record_id: str,
    payload: BreakGlassRequest,
    request: Request,
    network_zone: Optional[str] = Query(default=None),
    x_network_zone: Optional[str] = Header(default=None),
    claims: AccessTokenClaims = Depends(verify_token),
):
    """Audited 1-hour break-glass emergency override.

    1. Verifies RFC 9470 fresh MFA step-up (`acr` + `auth_time <= STEP_UP_MAX_AGE`).
       Responds 401 with `WWW-Authenticate` step-up challenge if missing or stale.
    2. Evaluates LumoAuth ABAC with `environment.break_glass_active = true` so
       eligibility and explicit `legal_hold` denies are still enforced by LumoAuth.
    3. Records the 1-hour grant, posts a signed webhook to the Privacy Officer
       receiver, and streams an OTLP log record to the local SIEM collector.
    """
    record = PATIENT_RECORDS.get(record_id)
    if not record:
        raise HTTPException(status_code=404, detail={"error": "record_not_found"})

    step_up_ok, challenge, step_up_details = check_step_up_authentication(
        claims, STEP_UP_MAX_AGE
    )
    if not step_up_ok:
        return JSONResponse(
            status_code=401,
            headers={"WWW-Authenticate": challenge or ""},
            content={
                "error": "insufficient_user_authentication",
                "error_description": "Break-glass override requires a fresh second factor (RFC 9470).",
                "step_up": step_up_details,
            },
        )

    raw_token = _bearer_from_request(request)
    zone = _network_zone(x_network_zone, network_zone)

    try:
        evaluation = evaluate_record_access(
            token=raw_token,
            record_id=record_id,
            record_attributes=record["attributes"],
            action="read",
            network_zone=zone,
            break_glass_active=True,
        )
    except LumoAuthError as exc:
        raise HTTPException(
            status_code=502,
            detail={"error": "abac_check_failed", "error_description": str(exc)},
        ) from exc

    if not evaluation["allowed"]:
        return JSONResponse(
            status_code=403,
            content={
                "error": "break_glass_denied",
                "error_description": (
                    "LumoAuth ABAC refused break-glass access (for example, record is on legal hold "
                    "or clinician lacks user.break_glass_eligible = true)."
                ),
                "decision": evaluation,
            },
        )

    now_dt = datetime.now(timezone.utc)
    expires_dt = now_dt + timedelta(seconds=BREAK_GLASS_TTL_SECONDS)
    grant = BreakGlassGrant(
        grant_id=f"bg_{uuid.uuid4().hex[:12]}",
        user_id=claims.sub,
        clinician_name=str(claims.claims.get("name") or claims.claims.get("email") or claims.sub),
        clinician_email=str(claims.claims.get("email") or claims.sub),
        record_id=record_id,
        patient_name=record["patient_name"],
        reason=payload.reason.strip(),
        urgency=payload.urgency,
        acr=str(step_up_details["acr"]),
        amr=list(step_up_details["amr"]),
        auth_time=int(step_up_details["auth_time"]),
        granted_at=now_dt.isoformat(),
        expires_at=expires_dt.isoformat(),
        expires_at_epoch=time.time() + BREAK_GLASS_TTL_SECONDS,
        network_zone=zone,
    )
    BREAK_GLASS_GRANTS.append(grant)

    webhook_ok, webhook_status = await notify_privacy_officer_webhook(grant)
    grant.webhook_delivered = webhook_ok
    grant.webhook_status = webhook_status
    grant.siem_delivered = await forward_break_glass_to_siem(grant)

    return JSONResponse(
        status_code=201,
        content={
            "grant": grant.to_dict(),
            "record": record,
            "decision": evaluation,
            "step_up": step_up_details,
        },
    )


@app.get("/api/privacy/audit")
async def privacy_audit_overview(
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Privacy Officer review feed: break-glass overrides, LumoAuth audit logs,
    active ABAC policies, and organization MFA policy.
    """
    lumo_audit_logs: List[Dict[str, Any]] = []
    abac_policies: List[Dict[str, Any]] = []
    mfa_policy: Optional[Dict[str, Any]] = None
    admin_errors: List[str] = []

    if LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY:
        api_base = f"{LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/api/v1"
        headers = {"X-API-Key": LUMOAUTH_API_KEY, "Accept": "application/json"}
        async with httpx.AsyncClient(timeout=8.0) as client:
            for key, path, params in [
                ("audit", "/admin/audit-logs", {"limit": 20}),
                ("policies", "/abac/policies", {"limit": 50}),
                ("mfa", "/admin/policies/mfa", None),
            ]:
                try:
                    resp = await client.get(api_base + path, params=params, headers=headers)
                    if resp.status_code == 200:
                        data = resp.json().get("data")
                        if key == "audit" and isinstance(data, list):
                            lumo_audit_logs = data
                        elif key == "policies" and isinstance(data, list):
                            abac_policies = data
                        elif key == "mfa" and isinstance(data, dict):
                            mfa_policy = data
                    else:
                        admin_errors.append(f"GET {path} returned HTTP {resp.status_code}")
                except httpx.HTTPError as exc:
                    admin_errors.append(f"GET {path} failed: {exc}")

    return {
        "reviewer": claims.claims.get("email") or claims.sub,
        "region": "EU" if "eu.app.lumoauth.dev" in LUMOAUTH_URL else "US",
        "break_glass_grants": list_break_glass_grants(),
        "lumo_audit_logs": lumo_audit_logs,
        "abac_policies": abac_policies,
        "mfa_policy": mfa_policy,
        "admin_errors": admin_errors,
    }


@app.post("/api/policies/propose")
def propose_abac_policy(
    payload: PolicyProposalRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Drafts a structured LumoAuth ABAC policy from plain clinical language.
    Returns a proposal for human review without changing LumoAuth.
    """
    draft = draft_policy_from_plain_language(payload.prompt)
    draft["proposed_by"] = claims.claims.get("email") or claims.sub
    return draft


@app.post("/api/policies/apply", status_code=201)
async def apply_abac_policy(
    payload: PolicyApplyRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Applies a reviewed ABAC policy proposal to LumoAuth via `POST /abac/policies`."""
    try:
        created = await apply_policy_to_lumoauth(payload.policy)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(
            status_code=400,
            detail={"error": "policy_apply_failed", "error_description": str(exc)},
        ) from exc
    return {
        "applied_by": claims.claims.get("email") or claims.sub,
        "policy": created,
    }


@app.get("/api/gdpr/requests")
def list_gdpr_requests(
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    return {
        "reviewer": claims.claims.get("email") or claims.sub,
        "requests": DSR_REQUESTS,
        "patients": [
            {
                "id": rec["id"],
                "mrn": rec["mrn"],
                "patient_name": rec["patient_name"],
                "patient_email": rec["patient_email"],
                "ward": rec["ward"],
                "legal_hold": bool(rec["attributes"].get("legal_hold", False)),
                "gdpr_erased": rec["gdpr_erased"],
                "gdpr_erased_at": rec["gdpr_erased_at"],
            }
            for rec in PATIENT_RECORDS.values()
        ],
    }


@app.post("/api/gdpr/patients/{patient_id}/export")
async def export_patient_gdpr_bundle(
    patient_id: str,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    requested_by = str(claims.claims.get("email") or claims.sub)
    try:
        return await build_gdpr_export(
            patient_id=patient_id,
            requested_by=requested_by,
            base_url=LUMOAUTH_URL,
            org_id=LUMOAUTH_ORG_ID,
            api_key=LUMOAUTH_API_KEY,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"error": "patient_not_found"}) from exc


@app.post("/api/gdpr/patients/{patient_id}/erase")
async def erase_patient_gdpr_record(
    patient_id: str,
    payload: ErasureRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    requested_by = str(claims.claims.get("email") or claims.sub)
    try:
        return await execute_gdpr_erasure(
            patient_id=patient_id,
            requested_by=requested_by,
            reason=payload.reason,
            base_url=LUMOAUTH_URL,
            org_id=LUMOAUTH_ORG_ID,
            api_key=LUMOAUTH_API_KEY,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"error": "patient_not_found"}) from exc
    except PermissionError as exc:
        raise HTTPException(
            status_code=409,
            detail={"error": "legal_hold_blocks_erasure", "error_description": str(exc)},
        ) from exc

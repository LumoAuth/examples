"""Carepoint Clinical Records API (FastAPI + lumoauth[fastapi,verify]).

Every read and write of a patient record is an ABAC decision of LumoAuth. An
override of one hour needs a recent second factor (RFC 9470). The privacy
officer reviews overrides, adds policies, and answers GDPR requests.
"""

from __future__ import annotations

import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

import httpx
from fastapi import Depends, FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from lumoauth.errors import LumoAuthError
from pydantic import BaseModel, Field

from abac import (
    BREAK_GLASS_GRANTS,
    BREAK_GLASS_TTL_SECONDS,
    BreakGlassGrant,
    active_break_glass_for,
    apply_policy_draft,
    build_environment,
    check_step_up_authentication,
    draft_policy_from_plain_language,
    evaluate_record_access,
    forward_break_glass_to_siem,
    list_break_glass_grants,
    notify_privacy_officer_webhook,
)
from access import (
    API_BASE,
    CONFIGURED,
    LUMOAUTH_API_KEY,
    PRIVACY_PERMISSION,
    REGION,
    Caller,
    can_manage_roster,
    current_caller,
    log,
    lumo_unavailable,
    privacy_officer,
    roster_manager,
)
from gdpr import DSR_REQUESTS, PATIENT_RECORDS, build_gdpr_export, execute_gdpr_erasure
from roster import STAFF, list_staff, set_shift, store_person, store_records

STEP_UP_MAX_AGE = int(os.environ.get("STEP_UP_MAX_AGE") or "300")

app = FastAPI(title="Carepoint Clinical Records API", version="1.0.0")


class NoteCreateRequest(BaseModel):
    body: str = Field(..., min_length=3, max_length=2000)


class BreakGlassRequest(BaseModel):
    reason: str = Field(..., min_length=12, max_length=500)
    urgency: str = Field(default="critical_clinical_emergency", max_length=60)


class ShiftUpdateRequest(BaseModel):
    on_shift: bool


class PolicyProposalRequest(BaseModel):
    prompt: str = Field(..., min_length=10, max_length=1000)


class PolicyApplyRequest(BaseModel):
    draft_id: str = Field(..., max_length=40)


class ErasureRequest(BaseModel):
    reason: str = Field(default="Erasure request of the patient", min_length=5, max_length=300)


def _record_or_404(record_id: str) -> Dict[str, Any]:
    record = PATIENT_RECORDS.get(record_id)
    if not record:
        raise HTTPException(status_code=404, detail={"error": "record_not_found"})
    return record


def _refused(error: str, record: Dict[str, Any], decision: Dict[str, Any], **extra: Any) -> JSONResponse:
    """A refusal names the record by its ID only. It never shows who the patient is."""
    return JSONResponse(
        status_code=403,
        content={
            "error": error,
            "record_summary": {
                "id": record["id"],
                "ward": record["ward"],
                "attributes": record["attributes"],
            },
            "decision": decision,
            **extra,
        },
    )


@app.get("/healthz")
def healthz() -> Dict[str, Any]:
    return {"status": "ok", "service": "carepoint-records-api", "configured": CONFIGURED}


@app.get("/api/me")
def get_me(caller: Caller = Depends(current_caller)) -> Dict[str, Any]:
    try:
        attributes = caller.lumo.abac.get_my_attributes().get("attributes", {})
    except LumoAuthError as exc:
        raise lumo_unavailable(exc) from exc
    _, _, step_up = check_step_up_authentication(caller.claims, STEP_UP_MAX_AGE)
    return {
        "user_id": caller.user_id,
        "email": caller.email,
        "name": caller.name,
        "network_zone": caller.network_zone,
        "step_up": step_up,
        "attributes": {
            slug: attributes.get(slug)
            for slug in ("department", "care_team", "on_shift", "break_glass_eligible")
        },
        "is_clinician": bool(attributes.get("care_team")),
        "is_privacy_officer": caller.has_permission(PRIVACY_PERMISSION),
        "can_manage_roster": can_manage_roster(caller)["allowed"],
    }


# ── Staff roster ─────────────────────────────────────────────────────────────


@app.get("/api/roster")
def read_roster(caller: Caller = Depends(current_caller)) -> Dict[str, Any]:
    state = can_manage_roster(caller)
    if not state["allowed"]:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "permission_required",
                "error_description": "Only an administrator who holds `abac.manage` and `users.edit` may open the roster.",
            },
        )
    return {"ready": state["ready"], "staff": list_staff(), "records": len(PATIENT_RECORDS)}


@app.post("/api/roster/store")
def store_roster(caller: Caller = Depends(roster_manager)) -> Dict[str, Any]:
    """Stores the attributes of the staff and of the patient records in LumoAuth."""
    missing = [person["name"] for person in STAFF if not person["user_id"]]
    if missing:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "seed_required",
                "error_description": "Run `npm run seed` and put the printed user IDs into .env first.",
            },
        )
    try:
        for person in STAFF:
            store_person(caller.lumo, person)
        records = store_records(caller.lumo)
    except LumoAuthError as exc:
        raise lumo_unavailable(exc) from exc
    return {"staff": list_staff(), "records": records}


@app.post("/api/roster/{key}/shift")
def update_shift(
    key: str, payload: ShiftUpdateRequest, caller: Caller = Depends(roster_manager)
) -> Dict[str, Any]:
    try:
        person = set_shift(caller.lumo, key, payload.on_shift)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"error": "person_not_found"}) from exc
    except LumoAuthError as exc:
        raise lumo_unavailable(exc) from exc
    return {"name": person["name"], "on_shift": payload.on_shift, "staff": list_staff()}


# ── Patient records ──────────────────────────────────────────────────────────


@app.get("/api/records")
def list_records(caller: Caller = Depends(current_caller)) -> Dict[str, Any]:
    """Asks about all records in one call (`POST /abac/check-bulk`)."""
    environment = build_environment(caller.network_zone)
    checks = [
        {"resource_type": "patient_record", "resource_id": record_id, "action": "read"}
        for record_id in PATIENT_RECORDS
    ]
    try:
        results = caller.lumo.abac.check_bulk(checks, environment=environment).get("results", [])
    except LumoAuthError as exc:
        raise lumo_unavailable(exc) from exc
    decisions = {item.get("resourceId"): item for item in results}

    summaries: List[Dict[str, Any]] = []
    for record_id, record in PATIENT_RECORDS.items():
        decision = decisions.get(record_id, {})
        allowed = decision.get("allowed") is True
        grant = active_break_glass_for(caller.user_id, record_id)
        summaries.append(
            {
                "id": record_id,
                "ward": record["ward"],
                "attributes": record["attributes"],
                "patient_name": record["patient_name"] if allowed else None,
                "mrn": record["mrn"] if allowed else None,
                "gdpr_erased": record["gdpr_erased"],
                "routine_allowed": allowed,
                "routine_reason": decision.get("reason", "Not evaluated"),
                "break_glass_grant": grant.to_dict() if grant else None,
            }
        )
    return {"network_zone": caller.network_zone, "records": summaries}


@app.get("/api/records/{record_id}")
def read_record(record_id: str, caller: Caller = Depends(current_caller)):
    record = _record_or_404(record_id)
    grant = active_break_glass_for(caller.user_id, record_id)
    try:
        # A grant never skips the decision: LumoAuth still applies legal holds.
        decision = evaluate_record_access(
            caller, record_id, record["attributes"], "read", break_glass_active=grant is not None
        )
    except LumoAuthError as exc:
        raise lumo_unavailable(exc) from exc
    if not decision["allowed"]:
        return _refused("abac_access_denied", record, decision)
    return {
        "record": record,
        "decision": decision,
        "break_glass_grant": grant.to_dict() if grant else None,
    }


@app.post("/api/records/{record_id}/notes", status_code=201)
def add_clinical_note(
    record_id: str, payload: NoteCreateRequest, caller: Caller = Depends(current_caller)
):
    """An override allows reading only, so a note always needs the routine policy."""
    record = _record_or_404(record_id)
    try:
        decision = evaluate_record_access(caller, record_id, record["attributes"], "write")
    except LumoAuthError as exc:
        raise lumo_unavailable(exc) from exc
    if not decision["allowed"]:
        return _refused("abac_write_denied", record, decision)
    note = {
        "id": f"note-{uuid.uuid4().hex[:8]}",
        "author": caller.name,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "body": payload.body.strip(),
    }
    record["notes"].insert(0, note)
    return {"note": note, "decision": decision}


@app.post("/api/records/{record_id}/break-glass", status_code=201)
async def invoke_break_glass(
    record_id: str, payload: BreakGlassRequest, caller: Caller = Depends(current_caller)
):
    """Grants read access for one hour.

    1. The token must prove a strong second factor from the last minutes.
       Otherwise the answer is 401 with the challenge of RFC 9470.
    2. LumoAuth decides with `break_glass_active`, so a legal hold and the
       attribute `break_glass_eligible` still count.
    3. The API records the grant, alerts the privacy officer, and informs the SIEM.
    """
    record = _record_or_404(record_id)
    satisfied, challenge, step_up = check_step_up_authentication(caller.claims, STEP_UP_MAX_AGE)
    if not satisfied:
        return JSONResponse(
            status_code=401,
            headers={"WWW-Authenticate": challenge or "Bearer"},
            content={
                "error": "insufficient_user_authentication",
                "error_description": "An override needs a recent second factor (RFC 9470).",
                "step_up": step_up,
            },
        )
    try:
        decision = await run_in_threadpool(
            evaluate_record_access, caller, record_id, record["attributes"], "read", True
        )
    except LumoAuthError as exc:
        raise lumo_unavailable(exc) from exc
    if not decision["allowed"]:
        return _refused(
            "break_glass_denied",
            record,
            decision,
            error_description="LumoAuth refused the override: the record is on legal hold, or you are not eligible.",
        )

    now = datetime.now(timezone.utc)
    grant = BreakGlassGrant(
        grant_id=f"bg_{uuid.uuid4().hex[:12]}",
        user_id=caller.user_id,
        clinician_name=caller.name,
        clinician_email=caller.email,
        record_id=record_id,
        reason=payload.reason.strip(),
        urgency=payload.urgency,
        acr=str(step_up["acr"]),
        amr=list(step_up["amr"]),
        auth_time=int(step_up["auth_time"]),
        granted_at=now.isoformat(),
        expires_at=(now + timedelta(seconds=BREAK_GLASS_TTL_SECONDS)).isoformat(),
        expires_at_epoch=time.time() + BREAK_GLASS_TTL_SECONDS,
        network_zone=caller.network_zone,
    )
    BREAK_GLASS_GRANTS.append(grant)
    grant.webhook_delivered, grant.webhook_status = await notify_privacy_officer_webhook(grant)
    grant.siem_delivered = await forward_break_glass_to_siem(grant)
    return {"grant": grant.to_dict(), "record": record, "decision": decision, "step_up": step_up}


# ── Privacy officer ──────────────────────────────────────────────────────────


@app.get("/api/privacy/audit")
async def privacy_audit_overview(officer: Caller = Depends(privacy_officer)) -> Dict[str, Any]:
    answers: Dict[str, List[Dict[str, Any]]] = {"audit": [], "policies": []}
    errors: List[str] = []
    headers = {"X-API-Key": LUMOAUTH_API_KEY, "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=8.0) as client:
        for key, path, params in (
            ("audit", "/admin/audit-logs", {"limit": 20}),
            ("policies", "/abac/policies", {"limit": 50}),
        ):
            try:
                resp = await client.get(API_BASE + path, params=params, headers=headers)
                if resp.status_code == 200:
                    answers[key] = resp.json().get("data") or []
                else:
                    errors.append(f"GET {path} answered {resp.status_code}")
            except httpx.HTTPError:
                errors.append(f"GET {path} failed")
    return {
        "reviewer": officer.email,
        "region": REGION,
        "break_glass_grants": list_break_glass_grants(),
        "lumo_audit_logs": answers["audit"],
        "abac_policies": [p for p in answers["policies"] if p.get("resourceType") == "patient_record"],
        "errors": errors,
        "requests": DSR_REQUESTS,
        "patients": [
            {
                "id": record["id"],
                "patient_name": record["patient_name"],
                "patient_email": record["patient_email"],
                "legal_hold": record["attributes"]["legal_hold"],
                "gdpr_erased": record["gdpr_erased"],
            }
            for record in PATIENT_RECORDS.values()
        ],
    }


@app.post("/api/policies/propose")
def propose_abac_policy(
    payload: PolicyProposalRequest, officer: Caller = Depends(privacy_officer)
) -> Dict[str, Any]:
    """Writes a draft. LumoAuth does not change."""
    try:
        return draft_policy_from_plain_language(payload.prompt)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail={"error": "draft_not_possible", "error_description": str(exc)},
        ) from exc


@app.post("/api/policies/apply", status_code=201)
async def apply_abac_policy(
    payload: PolicyApplyRequest, officer: Caller = Depends(privacy_officer)
) -> Dict[str, Any]:
    try:
        policy = await apply_policy_draft(payload.draft_id)
    except KeyError as exc:
        raise HTTPException(
            status_code=404,
            detail={"error": "draft_not_found", "error_description": "This draft is gone. Write a new one."},
        ) from exc
    except (RuntimeError, httpx.HTTPError) as exc:
        log.warning("The policy was not created: %s", exc)
        raise HTTPException(
            status_code=502,
            detail={
                "error": "policy_refused",
                "error_description": "LumoAuth did not create the policy. The log of the Records API has the reason.",
            },
        ) from exc
    return {"applied_by": officer.email, "policy": policy}


@app.post("/api/gdpr/patients/{patient_id}/export")
async def export_patient_gdpr_bundle(
    patient_id: str, officer: Caller = Depends(privacy_officer)
) -> Dict[str, Any]:
    _record_or_404(patient_id)
    return await build_gdpr_export(patient_id, officer.email)


@app.post("/api/gdpr/patients/{patient_id}/erase")
async def erase_patient_gdpr_record(
    patient_id: str, payload: ErasureRequest, officer: Caller = Depends(privacy_officer)
) -> Dict[str, Any]:
    _record_or_404(patient_id)
    try:
        return await execute_gdpr_erasure(patient_id, officer.email, payload.reason)
    except PermissionError as exc:
        raise HTTPException(
            status_code=409,
            detail={"error": "legal_hold_blocks_erasure", "error_description": str(exc)},
        ) from exc

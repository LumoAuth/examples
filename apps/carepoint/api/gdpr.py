"""Clinical patient records store and GDPR Data Subject Request (Art. 15, 17, 20)
export and erasure workflows for Carepoint (Northwind General Hospital).
"""

from __future__ import annotations

import hashlib
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

from abac import list_break_glass_grants


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# Fictional sample clinical records for Northwind General Hospital.
# Resource attributes mirror the values stored in LumoAuth ABAC.
PATIENT_RECORDS: Dict[str, Dict[str, Any]] = {
    "pat-1001": {
        "id": "pat-1001",
        "mrn": "NWH-48201",
        "patient_name": "Sofia Lindqvist",
        "patient_email": "sofia.lindqvist@example.com",
        "lumo_user_id_env": "PATIENT_SOFIA_USER_ID",
        "date_of_birth": "1984-06-14",
        "ward": "Cardiology Ward A",
        "attributes": {
            "record_care_team": "cardiology-ward-a",
            "record_department": "cardiology",
            "legal_hold": False,
        },
        "diagnosis": "Paroxysmal atrial fibrillation — post-ablation rhythm telemetry",
        "allergies": ["Penicillin"],
        "medications": [
            {"name": "Apixaban", "dose": "5 mg", "schedule": "Twice daily"},
            {"name": "Metoprolol succinate", "dose": "50 mg", "schedule": "Once daily"},
        ],
        "notes": [
            {
                "id": "note-1",
                "author": "Dr. Elena Rossi",
                "created_at": "2026-11-28T08:15:00+00:00",
                "body": "Sinus rhythm maintained over 24 hours. Resting heart rate 66 bpm. Continue telemetry through morning rounds.",
            }
        ],
        "gdpr_erased": False,
        "gdpr_erased_at": None,
        "consent_basis": "EU GDPR Art. 9(2)(h) — provision of health care",
    },
    "pat-1002": {
        "id": "pat-1002",
        "mrn": "NWH-48219",
        "patient_name": "Henrik Lindholm",
        "patient_email": "henrik.lindholm@example.com",
        "lumo_user_id_env": None,
        "date_of_birth": "1971-11-03",
        "ward": "Cardiology Ward A",
        "attributes": {
            "record_care_team": "cardiology-ward-a",
            "record_department": "cardiology",
            "legal_hold": True,
        },
        "diagnosis": "Post-catheterization follow-up (record sealed under regulatory legal hold)",
        "allergies": ["Iodinated contrast dye"],
        "medications": [
            {"name": "Clopidogrel", "dose": "75 mg", "schedule": "Once daily"},
        ],
        "notes": [
            {
                "id": "note-2",
                "author": "Compliance Office",
                "created_at": "2026-11-27T14:30:00+00:00",
                "body": "Sealed pending external clinical quality review. LumoAuth explicit deny policy blocks routine and break-glass reads.",
            }
        ],
        "gdpr_erased": False,
        "gdpr_erased_at": None,
        "consent_basis": "EU GDPR Art. 17(3)(e) — legal claim retention hold",
    },
    "pat-2001": {
        "id": "pat-2001",
        "mrn": "NWH-51042",
        "patient_name": "Amara Osei",
        "patient_email": "amara.osei@example.com",
        "lumo_user_id_env": None,
        "date_of_birth": "1990-02-22",
        "ward": "Oncology Ward B",
        "attributes": {
            "record_care_team": "oncology-ward-b",
            "record_department": "oncology",
            "legal_hold": False,
        },
        "diagnosis": "Adjuvant infusion protocol — cycle 3 cardiac safety monitoring",
        "allergies": ["No known drug allergies"],
        "medications": [
            {"name": "Ondansetron", "dose": "8 mg", "schedule": "Pre-infusion"},
            {"name": "Dexamethasone", "dose": "4 mg", "schedule": "Cycle days 1-3"},
        ],
        "notes": [
            {
                "id": "note-3",
                "author": "Oncology Attending",
                "created_at": "2026-11-28T11:45:00+00:00",
                "body": "Baseline echocardiogram normal. Flagged for urgent cardiology consult if troponin rises during night shift.",
            }
        ],
        "gdpr_erased": False,
        "gdpr_erased_at": None,
        "consent_basis": "EU GDPR Art. 9(2)(h) — provision of health care",
    },
}

# Log of GDPR Data Subject Requests processed through the Carepoint console.
DSR_REQUESTS: List[Dict[str, Any]] = []


def resolve_lumo_user_id(record: Dict[str, Any]) -> Optional[str]:
    env_key = record.get("lumo_user_id_env")
    if not env_key:
        return None
    val = os.environ.get(env_key, "").strip()
    return val or None


async def fetch_lumo_identity_and_audit(
    lumo_user_id: Optional[str],
    base_url: str,
    org_id: str,
    api_key: str,
) -> Dict[str, Any]:
    """Reads the patient's LumoAuth account record and audit entries using the
    Admin API (`GET /admin/users/{id}` and `GET /admin/audit-logs`), mirroring
    the LumoAuth privacy-requests verification recipe.
    """
    result: Dict[str, Any] = {
        "lumo_user_id": lumo_user_id,
        "account": None,
        "account_status": "unlinked",
        "audit_log_entries": [],
        "audit_entries_with_pii": 0,
    }
    if not lumo_user_id or not org_id or not api_key:
        return result

    api_base = f"{base_url.rstrip('/')}/orgs/{org_id}/api/v1"
    headers = {"X-API-Key": api_key, "Accept": "application/json"}

    async with httpx.AsyncClient(timeout=8.0) as client:
        # 1. Account lookup (404 after hard delete, anonymized email after soft erasure)
        try:
            user_resp = await client.get(f"{api_base}/admin/users/{lumo_user_id}", headers=headers)
            if user_resp.status_code == 200:
                account = user_resp.json().get("data")
                result["account"] = account
                email = str((account or {}).get("email", ""))
                if email.endswith(".invalid") or not (account or {}).get("isActive", True):
                    result["account_status"] = "anonymized"
                else:
                    result["account_status"] = "active"
            elif user_resp.status_code == 404:
                result["account_status"] = "hard_deleted"
            else:
                result["account_status"] = f"http_{user_resp.status_code}"
        except httpx.HTTPError:
            result["account_status"] = "unreachable"

        # 2. Audit log entries where the person is actor or target
        seen_ids = set()
        combined: List[Dict[str, Any]] = []
        for param in ("actorId", "targetId"):
            try:
                log_resp = await client.get(
                    f"{api_base}/admin/audit-logs",
                    params={param: lumo_user_id, "limit": 50},
                    headers=headers,
                )
                if log_resp.status_code == 200:
                    for entry in log_resp.json().get("data", []):
                        entry_id = entry.get("id")
                        if entry_id not in seen_ids:
                            seen_ids.add(entry_id)
                            combined.append(entry)
            except httpx.HTTPError:
                pass
        result["audit_log_entries"] = combined

    return result


async def build_gdpr_export(
    patient_id: str,
    requested_by: str,
    base_url: str,
    org_id: str,
    api_key: str,
) -> Dict[str, Any]:
    """Builds a GDPR Art. 15 / Art. 20 data portability export for one patient."""
    record = PATIENT_RECORDS.get(patient_id)
    if not record:
        raise KeyError(f"Unknown patient record: {patient_id}")

    lumo_user_id = resolve_lumo_user_id(record)
    lumo_data = await fetch_lumo_identity_and_audit(lumo_user_id, base_url, org_id, api_key)

    break_glass_history = [
        g for g in list_break_glass_grants() if g.get("record_id") == patient_id
    ]

    region = "EU" if "eu.app.lumoauth.dev" in base_url else "US"
    export_id = f"dsr_exp_{uuid.uuid4().hex[:12]}"
    created_at = _utc_now_iso()

    bundle = {
        "export_id": export_id,
        "article": "GDPR Art. 15 (Right of Access) & Art. 20 (Data Portability)",
        "generated_at": created_at,
        "requested_by": requested_by,
        "data_controller": "Northwind General Hospital (fictional)",
        "residency": {
            "region": region,
            "lumoauth_url": base_url,
            "organization": org_id,
            "patient_self_service_url": f"{base_url.rstrip('/')}/account/privacy",
            "portal_subject_requests_url": f"{base_url.rstrip('/')}/orgs/{org_id or '<org>'}/portal/gdpr/dsr",
            "portal_ropa_url": f"{base_url.rstrip('/')}/orgs/{org_id or '<org>'}/portal/gdpr/processing-activities",
        },
        "clinical_record": {
            "id": record["id"],
            "mrn": record["mrn"],
            "patient_name": record["patient_name"],
            "patient_email": record["patient_email"],
            "date_of_birth": record["date_of_birth"],
            "ward": record["ward"],
            "attributes": record["attributes"],
            "diagnosis": record["diagnosis"],
            "allergies": record["allergies"],
            "medications": record["medications"],
            "notes": record["notes"],
            "consent_basis": record["consent_basis"],
            "gdpr_erased": record["gdpr_erased"],
        },
        "emergency_access_log": break_glass_history,
        "lumoauth_identity": lumo_data,
    }

    DSR_REQUESTS.insert(
        0,
        {
            "request_id": export_id,
            "type": "export",
            "article": "Art. 15 / Art. 20",
            "patient_id": patient_id,
            "patient_label": record["patient_name"],
            "requested_by": requested_by,
            "status": "completed",
            "created_at": created_at,
            "lumo_account_status": lumo_data["account_status"],
            "audit_entries_count": len(lumo_data["audit_log_entries"]),
        },
    )
    return bundle


async def execute_gdpr_erasure(
    patient_id: str,
    requested_by: str,
    reason: str,
    base_url: str,
    org_id: str,
    api_key: str,
) -> Dict[str, Any]:
    """Executes GDPR Art. 17 anonymization on Carepoint's clinical record while
    preserving legally required audit records and checking LumoAuth portal DSR status.

    Records under active regulatory legal hold cannot be erased (Art. 17(3)(e)).
    """
    record = PATIENT_RECORDS.get(patient_id)
    if not record:
        raise KeyError(f"Unknown patient record: {patient_id}")

    if bool(record["attributes"].get("legal_hold", False)):
        raise PermissionError(
            "Record is under regulatory legal hold (GDPR Art. 17(3)(e)); erasure is blocked until the hold is lifted."
        )

    erased_at = _utc_now_iso()
    digest = hashlib.sha256(f"{patient_id}:{record['patient_email']}".encode("utf-8")).hexdigest()[:12]

    record["patient_name"] = f"[erased:{digest}]"
    record["patient_email"] = f"erased-{digest}@deleted.invalid"
    record["date_of_birth"] = "REDACTED"
    record["allergies"] = ["REDACTED"]
    record["notes"] = [
        {
            "id": f"erasure-{digest}",
            "author": requested_by,
            "created_at": erased_at,
            "body": f"Personal clinical identifiers anonymized under GDPR Art. 17 ({reason}). Retained processing metadata only.",
        }
    ]
    record["gdpr_erased"] = True
    record["gdpr_erased_at"] = erased_at

    lumo_user_id = resolve_lumo_user_id(record)
    lumo_status = await fetch_lumo_identity_and_audit(lumo_user_id, base_url, org_id, api_key)

    request_id = f"dsr_era_{uuid.uuid4().hex[:12]}"
    portal_dsr_url = f"{base_url.rstrip('/')}/orgs/{org_id or '<org>'}/portal/gdpr/dsr"
    account_privacy_url = f"{base_url.rstrip('/')}/account/privacy"

    entry = {
        "request_id": request_id,
        "type": "erasure",
        "article": "Art. 17",
        "patient_id": patient_id,
        "patient_label": record["patient_name"],
        "requested_by": requested_by,
        "reason": reason,
        "status": "completed_in_carepoint",
        "created_at": erased_at,
        "lumo_account_status": lumo_status["account_status"],
        "audit_entries_count": len(lumo_status["audit_log_entries"]),
        "next_step": (
            "LumoAuth account erasure is executed in the LumoAuth portal under Subject requests "
            f"({portal_dsr_url}) after the patient files a request at {account_privacy_url}."
        ),
        "portal_dsr_url": portal_dsr_url,
        "account_privacy_url": account_privacy_url,
    }
    DSR_REQUESTS.insert(0, entry)
    return entry

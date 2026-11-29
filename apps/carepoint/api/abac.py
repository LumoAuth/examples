"""ABAC evaluation, RFC 9470 MFA step-up verification, break-glass overrides,
signed privacy-officer webhook dispatch, OTLP SIEM export, and plain-language
policy drafting for Carepoint.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import time
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional, Tuple

import httpx
from lumoauth import LumoAuth
from lumoauth.errors import LumoAuthError
from lumoauth.verify import AccessTokenClaims

# Authentication Context Class References that satisfy a second-factor step-up
# in LumoAuth (tier 3 authenticator app/push or stronger, phishing-resistant).
STRONG_MFA_ACRS = frozenset(
    {
        "urn:lumoauth:acr:mfa",
        "urn:lumoauth:acr:mfa:strong",
        "urn:lumoauth:acr:mfa:phr",
    }
)

BREAK_GLASS_TTL_SECONDS = 3600  # 1-hour emergency access grant


@dataclass
class BreakGlassGrant:
    grant_id: str
    user_id: str
    clinician_name: str
    clinician_email: str
    record_id: str
    patient_name: str
    reason: str
    urgency: str
    acr: str
    amr: List[str]
    auth_time: int
    granted_at: str
    expires_at: str
    expires_at_epoch: float
    network_zone: str
    webhook_delivered: bool = False
    webhook_status: Optional[int] = None
    siem_delivered: bool = False

    def is_active(self, now: Optional[float] = None) -> bool:
        return (now if now is not None else time.time()) < self.expires_at_epoch

    def to_dict(self) -> Dict[str, Any]:
        payload = asdict(self)
        payload["active"] = self.is_active()
        payload["remaining_seconds"] = max(0, int(self.expires_at_epoch - time.time()))
        return payload


# In-memory store of audited break-glass overrides (keyed by grant_id).
# A production hospital deployment stores these in an append-only database table.
BREAK_GLASS_GRANTS: List[BreakGlassGrant] = []


def lumo_client_for_token(token: str) -> LumoAuth:
    """Builds a LumoAuth client bound to the signed-in caller's access token.

    LumoAuth ABAC evaluation and attribute write endpoints require a user
    access token (`abac:read` / `abac:write`), never an organization API key.
    """
    return LumoAuth(
        base_url=os.environ.get("LUMOAUTH_URL", "https://eu.app.lumoauth.dev"),
        org_id=os.environ.get("LUMOAUTH_ORG_ID", ""),
        token_provider=lambda: token,
    )


def active_break_glass_for(user_id: str, record_id: str) -> Optional[BreakGlassGrant]:
    now = time.time()
    for grant in reversed(BREAK_GLASS_GRANTS):
        if grant.user_id == user_id and grant.record_id == record_id and grant.is_active(now):
            return grant
    return None


def list_break_glass_grants() -> List[Dict[str, Any]]:
    return [g.to_dict() for g in reversed(BREAK_GLASS_GRANTS)]


def check_step_up_authentication(
    claims: AccessTokenClaims, max_age: int
) -> Tuple[bool, Optional[str], Dict[str, Any]]:
    """Checks RFC 9470 authentication strength (`acr`) and recency (`auth_time`).

    Returns `(ok, www_authenticate_header, details)`.
    """
    acr = claims.claims.get("acr")
    amr = claims.claims.get("amr") or []
    auth_time = claims.claims.get("auth_time")
    now = int(time.time())
    age_seconds = (now - auth_time) if isinstance(auth_time, int) else None
    is_strong = isinstance(acr, str) and acr in STRONG_MFA_ACRS
    is_recent = isinstance(age_seconds, int) and 0 <= age_seconds <= max_age

    details = {
        "acr": acr,
        "amr": amr if isinstance(amr, list) else [str(amr)],
        "auth_time": auth_time,
        "age_seconds": age_seconds,
        "required_max_age": max_age,
        "required_acr": "urn:lumoauth:acr:mfa",
        "satisfied": is_strong and is_recent,
    }
    if is_strong and is_recent:
        return True, None, details

    if not is_strong:
        desc = "A second factor (passkey, push, or authenticator app) is required for break-glass access"
    else:
        desc = f"Second-factor authentication must be within the last {max_age} seconds"

    challenge = (
        'Bearer error="insufficient_user_authentication", '
        f'error_description="{desc}", '
        f'acr_values="urn:lumoauth:acr:mfa", max_age="{max_age}"'
    )
    return False, challenge, details


def build_environment_context(
    network_zone: str, break_glass_active: bool = False
) -> Dict[str, Any]:
    """Builds the custom environment attributes sent to LumoAuth ABAC check.

    LumoAuth always computes clock values (`environment.hour`, `dayOfWeek`,
    `isWeekend`) and request facts (`ip`, `userAgent`) server-side in UTC.
    Only defined custom environment attributes are forwarded in `environment`.
    """
    zone = network_zone.strip().lower() if network_zone else "external"
    if zone not in {"hospital", "vpn", "external"}:
        zone = "external"
    return {
        "network_zone": zone,
        "break_glass_active": bool(break_glass_active),
    }


def evaluate_record_access(
    token: str,
    record_id: str,
    record_attributes: Mapping[str, Any],
    action: str,
    network_zone: str,
    break_glass_active: bool = False,
) -> Dict[str, Any]:
    """Calls LumoAuth ABAC `POST /abac/check` and enriches any denial with
    the exact failing attributes so the portal can explain why access failed.
    """
    client = lumo_client_for_token(token)
    environment = build_environment_context(
        network_zone=network_zone,
        break_glass_active=break_glass_active,
    )
    now_utc = datetime.now(timezone.utc)

    decision = client.abac.check(
        "patient_record",
        action,
        resource_id=record_id,
        context=environment,
    )

    caller_attrs: Dict[str, Any] = {}
    try:
        me = client.abac.get_my_attributes()
        caller_attrs = me.get("attributes", {}) if isinstance(me, dict) else {}
    except LumoAuthError:
        caller_attrs = {}

    allowed = bool(decision.get("allowed", False))
    failed_attributes = (
        []
        if allowed
        else explain_denial(
            caller_attrs=caller_attrs,
            record_attrs=record_attributes,
            environment=environment,
            action=action,
            reason=str(decision.get("reason", "")),
        )
    )

    return {
        "allowed": allowed,
        "reason": decision.get("reason", "No matching policies - default deny"),
        "matched_policies": decision.get("matchedPolicies", []),
        "failed_attributes": failed_attributes,
        "evaluated_context": {
            "user": {
                "department": caller_attrs.get("department"),
                "care_team": caller_attrs.get("care_team"),
                "on_shift": caller_attrs.get("on_shift", False),
                "clearance": caller_attrs.get("clearance"),
                "break_glass_eligible": caller_attrs.get("break_glass_eligible", False),
            },
            "resource": {
                "id": record_id,
                "record_care_team": record_attributes.get("record_care_team"),
                "record_department": record_attributes.get("record_department"),
                "legal_hold": bool(record_attributes.get("legal_hold", False)),
            },
            "environment": {
                **environment,
                "utc_hour": now_utc.hour,
                "evaluated_at": now_utc.isoformat(),
            },
        },
        "break_glass_eligible": bool(caller_attrs.get("break_glass_eligible", False))
        and not bool(record_attributes.get("legal_hold", False))
        and action == "read",
    }


def explain_denial(
    caller_attrs: Mapping[str, Any],
    record_attrs: Mapping[str, Any],
    environment: Mapping[str, Any],
    action: str,
    reason: str,
) -> List[Dict[str, Any]]:
    """Identifies the exact user, resource, or environment attribute(s) that
    prevented the care-team policy from allowing access.
    """
    failures: List[Dict[str, Any]] = []

    if bool(record_attrs.get("legal_hold", False)):
        failures.append(
            {
                "attribute": "resource.legal_hold",
                "label": "Legal hold",
                "expected": False,
                "actual": True,
                "severity": "explicit_deny",
                "message": "This record is under regulatory legal hold. A deny policy overrides all allow policies, including break-glass.",
            }
        )
        return failures

    expected_team = record_attrs.get("record_care_team")
    actual_team = caller_attrs.get("care_team")
    if expected_team and actual_team != expected_team:
        failures.append(
            {
                "attribute": "user.care_team",
                "label": "Care team",
                "expected": expected_team,
                "actual": actual_team if actual_team is not None else "(unset)",
                "severity": "mismatch",
                "message": f"Record belongs to care team `{expected_team}`, but your attribute `user.care_team` is `{actual_team or 'unset'}`.",
            }
        )

    expected_dept = record_attrs.get("record_department")
    actual_dept = caller_attrs.get("department")
    if expected_dept and actual_dept != expected_dept:
        failures.append(
            {
                "attribute": "user.department",
                "label": "Department",
                "expected": expected_dept,
                "actual": actual_dept if actual_dept is not None else "(unset)",
                "severity": "mismatch",
                "message": f"Record belongs to `{expected_dept}`, but `user.department` is `{actual_dept or 'unset'}`.",
            }
        )

    on_shift = caller_attrs.get("on_shift", False)
    if on_shift is not True:
        failures.append(
            {
                "attribute": "user.on_shift",
                "label": "Active shift",
                "expected": True,
                "actual": bool(on_shift),
                "severity": "mismatch",
                "message": "Routine clinical access requires `user.on_shift = true`. Clinicians off shift must invoke audited break-glass for emergencies.",
            }
        )

    zone = environment.get("network_zone", "external")
    if zone != "hospital":
        failures.append(
            {
                "attribute": "environment.network_zone",
                "label": "Hospital network",
                "expected": "hospital",
                "actual": zone,
                "severity": "mismatch",
                "message": f"Routine access requires `environment.network_zone = hospital` (current zone: `{zone}`).",
            }
        )

    if action == "write" and environment.get("break_glass_active"):
        failures.append(
            {
                "attribute": "action",
                "label": "Break-glass action limit",
                "expected": "read",
                "actual": "write",
                "severity": "mismatch",
                "message": "Break-glass emergency override permits read-only inspection (`action = read`), never record edits.",
            }
        )

    if not failures:
        failures.append(
            {
                "attribute": "policy",
                "label": "Policy decision",
                "expected": "allow",
                "actual": "deny",
                "severity": "default_deny",
                "message": reason or "No active ABAC policy matched the request attributes.",
            }
        )

    return failures


def sign_webhook_header(secret: str, timestamp: int, delivery_id: str, raw_body: bytes) -> str:
    """Computes the exact HMAC-SHA256 header format used by LumoAuth webhooks:
    `kid=carepoint-local,t=<unix>,id=<delivery_id>,v1=<hex_hmac>`.
    """
    mac = hmac.new(secret.encode("utf-8"), digestmod=hashlib.sha256)
    mac.update(f"{timestamp}.{delivery_id}.".encode("utf-8"))
    mac.update(raw_body)
    return f"kid=carepoint-local,t={timestamp},id={delivery_id},v1={mac.hexdigest()}"


async def notify_privacy_officer_webhook(grant: BreakGlassGrant) -> Tuple[bool, Optional[int]]:
    """Sends a signed break-glass alert to the Privacy Officer webhook receiver
    (`/api/webhooks/break-glass` in the Next.js portal).
    """
    app_url = os.environ.get("APP_URL", "http://localhost:3000").rstrip("/")
    target = f"{app_url}/api/webhooks/break-glass"
    secret = os.environ.get("BREAK_GLASS_WEBHOOK_SECRET", "")
    delivery_id = f"bg_{uuid.uuid4().hex[:16]}"
    ts = int(time.time())

    envelope = {
        "event": "carepoint.break_glass.granted",
        "timestamp": grant.granted_at,
        "organization": os.environ.get("LUMOAUTH_ORG_ID", ""),
        "data": grant.to_dict(),
    }
    raw_body = json.dumps(envelope, separators=(",", ":")).encode("utf-8")

    headers = {
        "Content-Type": "application/json",
        "X-LumoAuth-Event": "carepoint.break_glass.granted",
        "X-LumoAuth-Delivery": delivery_id,
    }
    if secret:
        headers["X-LumoAuth-Signature"] = sign_webhook_header(secret, ts, delivery_id, raw_body)

    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.post(target, content=raw_body, headers=headers)
        return (200 <= resp.status_code < 300), resp.status_code
    except httpx.HTTPError:
        return False, None


async def forward_break_glass_to_siem(grant: BreakGlassGrant) -> bool:
    """Posts an OTLP/HTTP JSON log record to the hospital OpenTelemetry Collector
    using the same schema that LumoAuth SIEM log sinks emit.
    """
    collector_url = os.environ.get("SIEM_COLLECTOR_URL", "http://localhost:4318").rstrip("/")
    time_nano = str(int(time.time() * 1_000_000_000))
    org_slug = os.environ.get("LUMOAUTH_ORG_ID", "northwind-health")

    otlp_payload = {
        "resourceLogs": [
            {
                "resource": {
                    "attributes": [
                        {"key": "service.name", "value": {"stringValue": "carepoint-records-api"}},
                        {"key": "service.namespace", "value": {"stringValue": "carepoint"}},
                    ]
                },
                "scopeLogs": [
                    {
                        "scope": {"name": "carepoint.break_glass", "version": "1.0"},
                        "logRecords": [
                            {
                                "timeUnixNano": time_nano,
                                "severityNumber": 13,
                                "severityText": "WARN",
                                "body": {
                                    "stringValue": (
                                        f"Break-glass override granted to {grant.clinician_email} "
                                        f"for record {grant.record_id}: {grant.reason}"
                                    )
                                },
                                "attributes": [
                                    {"key": "lumoauth.tenant.slug", "value": {"stringValue": org_slug}},
                                    {"key": "event.name", "value": {"stringValue": "carepoint.break_glass.granted"}},
                                    {"key": "event.action", "value": {"stringValue": "break_glass"}},
                                    {"key": "event.outcome", "value": {"stringValue": "success"}},
                                    {"key": "enduser.id", "value": {"stringValue": grant.user_id}},
                                    {"key": "enduser.name", "value": {"stringValue": grant.clinician_email}},
                                    {"key": "carepoint.record_id", "value": {"stringValue": grant.record_id}},
                                    {"key": "carepoint.grant_id", "value": {"stringValue": grant.grant_id}},
                                    {"key": "carepoint.mfa.acr", "value": {"stringValue": grant.acr}},
                                    {"key": "carepoint.expires_at", "value": {"stringValue": grant.expires_at}},
                                ],
                            }
                        ],
                    }
                ],
            }
        ]
    }
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.post(f"{collector_url}/v1/logs", json=otlp_payload)
        return 200 <= resp.status_code < 300
    except httpx.HTTPError:
        return False


def draft_policy_from_plain_language(prompt: str) -> Dict[str, Any]:
    """Translates a plain-language clinical access sentence into a structured
    LumoAuth ABAC policy proposal for human review.

    Nothing is saved until the privacy officer reviews the draft and explicitly
    submits it to `POST /api/policies/apply` (`POST /orgs/{orgId}/api/v1/abac/policies`).
    """
    text = prompt.strip()
    lower = text.lower()

    # Determine effect
    is_deny = any(
        word in lower
        for word in ("deny", "block", "forbid", "never allow", "prohibit", "cannot", "must not")
    )
    effect = "deny" if is_deny else "allow"

    # Determine actions
    actions: List[str] = []
    if any(w in lower for w in ("read", "view", "open", "inspect")):
        actions.append("read")
    if any(w in lower for w in ("write", "edit", "update", "modify", "note")):
        actions.append("write")
    action_str = ",".join(actions) if actions else "read"

    conditions: List[Dict[str, Any]] = []
    explanations: List[str] = []

    # Department detection
    dept_match = re.search(
        r"\b(cardiology|oncology|neurology|pediatrics|emergency|radiology|privacy)\b",
        lower,
    )
    if dept_match:
        dept = dept_match.group(1)
        conditions.append({"subject": "user.department", "operator": "equals", "value": dept})
        conditions.append(
            {"subject": "resource.record_department", "operator": "equals", "value": dept}
        )
        explanations.append(
            f"Matches clinicians in department `{dept}` accessing `{dept}` patient records."
        )

    # Care team detection (e.g. cardiology-ward-a, oncology-ward-b, ward-c)
    team_match = re.search(r"\b([a-z]+-ward-[a-z0-9]+|care-team-[a-z0-9-]+)\b", lower)
    if team_match:
        team = team_match.group(1)
        conditions.append({"subject": "user.care_team", "operator": "equals", "value": team})
        conditions.append(
            {"subject": "resource.record_care_team", "operator": "equals", "value": team}
        )
        explanations.append(f"Restricts access to care team `{team}`.")

    # Shift requirement
    if "off shift" in lower or "off-shift" in lower:
        conditions.append({"subject": "user.on_shift", "operator": "equals", "value": False})
        explanations.append("Applies when the clinician is off shift (`user.on_shift = false`).")
    elif "on shift" in lower or "on-shift" in lower or "active shift" in lower:
        conditions.append({"subject": "user.on_shift", "operator": "equals", "value": True})
        explanations.append("Requires the clinician to be on an active shift (`user.on_shift = true`).")

    # Network zone
    if "external" in lower or "outside" in lower or "remote" in lower:
        conditions.append(
            {"subject": "environment.network_zone", "operator": "equals", "value": "external"}
        )
        explanations.append("Targets requests arriving from an external network.")
    elif "hospital network" in lower or "on-site" in lower or "hospital" in lower:
        conditions.append(
            {"subject": "environment.network_zone", "operator": "equals", "value": "hospital"}
        )
        explanations.append("Requires the verified hospital network (`environment.network_zone = hospital`).")

    # Legal hold
    if "legal hold" in lower:
        conditions.append({"subject": "resource.legal_hold", "operator": "equals", "value": True})
        explanations.append("Targets records flagged with `resource.legal_hold = true`.")

    # Working hours window (e.g. "between 07:00 and 19:00" or "hours 7 to 19")
    hours_match = re.search(r"(\d{1,2})(?::00)?\s*(?:to|and|-)\s*(\d{1,2})(?::00)?", lower)
    if hours_match:
        start_h, end_h = int(hours_match.group(1)), int(hours_match.group(2))
        if 0 <= start_h <= 23 and 0 <= end_h <= 23:
            conditions.append({"subject": "environment.hour", "operator": "gte", "value": start_h})
            conditions.append({"subject": "environment.hour", "operator": "lte", "value": end_h})
            explanations.append(
                f"Enforces UTC working hours between {start_h:02d}:00 and {end_h:02d}:00 via server-computed `environment.hour`."
            )

    # Break-glass
    if "break glass" in lower or "break-glass" in lower or "emergency" in lower:
        conditions.append(
            {"subject": "user.break_glass_eligible", "operator": "equals", "value": True}
        )
        conditions.append(
            {"subject": "environment.break_glass_active", "operator": "equals", "value": True}
        )
        explanations.append(
            "Requires break-glass eligibility and an active verified break-glass grant."
        )

    if not conditions:
        conditions = [
            {"subject": "user.on_shift", "operator": "equals", "value": True},
            {"subject": "environment.network_zone", "operator": "equals", "value": "hospital"},
        ]
        explanations.append(
            "Default clinical baseline: clinician on shift and connected to the hospital network."
        )

    title_prefix = "Deny" if effect == "deny" else "Allow"
    subject_tag = (
        dept_match.group(1).title()
        if dept_match
        else (team_match.group(1) if team_match else "clinical")
    )
    policy_name = f"{title_prefix} {subject_tag} {action_str.replace(',', ' and ')} (draft)"

    proposal = {
        "name": policy_name,
        "description": text,
        "resourceType": "patient_record",
        "action": action_str,
        "effect": effect,
        "priority": 200 if effect == "deny" else 110,
        "conditions": {
            "operator": "AND",
            "conditions": conditions,
        },
    }

    return {
        "source_prompt": text,
        "proposal": proposal,
        "explanations": explanations,
        "notes": [
            "Review every condition before applying. Nothing changes in LumoAuth until you apply the draft.",
            "LumoAuth evaluates each condition against fixed values; for roles and relationships, also see AI policy authoring in the LumoAuth portal.",
        ],
    }


async def apply_policy_to_lumoauth(policy_payload: Dict[str, Any]) -> Dict[str, Any]:
    """Creates the reviewed ABAC policy in LumoAuth via `POST /orgs/{orgId}/api/v1/abac/policies`."""
    base_url = os.environ.get("LUMOAUTH_URL", "https://eu.app.lumoauth.dev").rstrip("/")
    org_id = os.environ.get("LUMOAUTH_ORG_ID", "")
    api_key = os.environ.get("LUMOAUTH_API_KEY", "")
    if not org_id or not api_key:
        raise ValueError("LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY are required to apply ABAC policies.")

    endpoint = f"{base_url}/orgs/{org_id}/api/v1/abac/policies"
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(
            endpoint,
            headers={
                "X-API-Key": api_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            json=policy_payload,
        )
    body = resp.json() if resp.content else {}
    if resp.status_code >= 400:
        raise RuntimeError(f"POST /abac/policies answered {resp.status_code}: {body}")
    return body.get("data", body)

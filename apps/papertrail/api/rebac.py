"""LumoAuth ReBAC (Zanzibar), AuthZEN 1.0, RBAC, and Magic-Link client helpers.

Wraps the published `lumoauth` Python SDK (`LumoAuth.zanzibar` and
`LumoAuth.permissions`) plus direct calls to AuthZEN 1.0 evaluation endpoints
and the organization magic-link endpoint. Every outbound request is recorded as
a sanitized trace step for Papertrail's "How this works" panel.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

import httpx
from lumoauth import LumoAuth
from lumoauth.errors import LumoAuthApiError, LumoAuthError

DOCS_ZANZIBAR = "https://docs.lumoauth.dev/authorization/zanzibar"
DOCS_ZANZIBAR_GUIDE = "https://docs.lumoauth.dev/user-guide/access-control/zanzibar"
DOCS_CHECK = "https://docs.lumoauth.dev/authorization/check"
DOCS_AUTHZEN = "https://docs.lumoauth.dev/agents/fine-grained-authz"
DOCS_MAGIC_LINK = "https://docs.lumoauth.dev/user-guide/authentication/magic-link"


@dataclass
class TraceRecorder:
    """Collects sanitized HTTP flow steps for the frontend HowThisWorks panel."""

    steps: List[Dict[str, Any]] = field(default_factory=list)

    def add(
        self,
        *,
        title: str,
        method: str,
        url: str,
        status: Optional[int],
        state: str,
        note: str,
        docs_href: str,
        error: Optional[str] = None,
        payload: Optional[Dict[str, Any]] = None,
        elapsed_ms: Optional[int] = None,
    ) -> None:
        step: Dict[str, Any] = {
            "id": f"step-{uuid.uuid4().hex[:8]}",
            "title": title,
            "state": state,
            "request": {"method": method, "url": url},
            "note": note,
            "docsHref": docs_href,
        }
        if status is not None:
            step["status"] = status
        if error:
            step["error"] = error
        if payload is not None:
            step["payload"] = payload
        if elapsed_ms is not None:
            step["elapsedMs"] = elapsed_ms
        self.steps.append(step)


def format_tuple_spec(
    *,
    object_namespace: str,
    object_id: str,
    relation: str,
    user_namespace: str,
    user_id: str,
    user_relation: str = "",
    portal_base: str = "",
) -> Dict[str, Any]:
    """Formats one Zanzibar tuple with portal links and canonical string form."""
    subject = f"{user_namespace}:{user_id}" + (f"#{user_relation}" if user_relation else "")
    tuple_string = f"{object_namespace}:{object_id}#{relation}@{subject}"
    return {
        "objectNamespace": object_namespace,
        "objectId": object_id,
        "object": f"{object_namespace}:{object_id}",
        "relation": relation,
        "userNamespace": user_namespace,
        "userId": user_id,
        "userRelation": user_relation,
        "subject": subject,
        "tuple": tuple_string,
        "portalCreateUrl": f"{portal_base}/zanzibar/tuples/create" if portal_base else None,
        "portalTuplesUrl": f"{portal_base}/zanzibar/tuples" if portal_base else None,
    }


def collect_tree_subjects(node: Dict[str, Any]) -> List[str]:
    """Extracts every unique direct or userset leaf subject from an expand tree."""
    found: List[str] = []
    for subj in node.get("subjects") or []:
        if isinstance(subj, str) and subj not in found:
            found.append(subj)
    for child in node.get("children") or []:
        if isinstance(child, dict):
            for subj in collect_tree_subjects(child):
                if subj not in found:
                    found.append(subj)
    return found


def describe_paths_for_subject(
    tree: Dict[str, Any],
    target_subject: str,
    group_expansions: Dict[str, List[str]],
    trail: Optional[List[Dict[str, str]]] = None,
) -> List[List[Dict[str, str]]]:
    """Walks a LumoAuth Zanzibar expand tree to explain EVERY path granting access.

    Each returned path is ordered from the target user up to the requested
    document relation, for example:
      1. user:<liam> -> member of group:design-team
      2. group:design-team#member -> viewer of folder:design-specs
      3. folder:design-specs -> parent of document:design-tokens
      4. document:design-tokens#viewer
    """
    current_trail = list(trail or [])
    node_obj = str(tree.get("object") or "")
    node_rel = str(tree.get("relation") or "")
    node_type = str(tree.get("type") or "leaf")
    step_entry = {"object": node_obj, "relation": node_rel, "nodeType": node_type}

    if not current_trail or (
        current_trail[-1]["object"] != node_obj or current_trail[-1]["relation"] != node_rel
    ):
        current_trail.append(step_entry)

    paths: List[List[Dict[str, str]]] = []
    for subj in tree.get("subjects") or []:
        if subj == target_subject:
            direct_path = [
                {"object": target_subject, "relation": "direct_subject", "nodeType": "subject"}
            ] + list(reversed(current_trail))
            paths.append(direct_path)
        elif "#" in subj and subj in group_expansions:
            if target_subject in group_expansions[subj]:
                group_obj, group_rel = subj.split("#", 1)
                userset_path = [
                    {"object": target_subject, "relation": "direct_subject", "nodeType": "subject"},
                    {"object": group_obj, "relation": group_rel, "nodeType": "userset"},
                ] + list(reversed(current_trail))
                paths.append(userset_path)

    for child in tree.get("children") or []:
        if isinstance(child, dict):
            paths.extend(
                describe_paths_for_subject(child, target_subject, group_expansions, current_trail)
            )
    return paths


class RebacService:
    """Encapsulates all authorization and magic-link calls to LumoAuth."""

    def __init__(
        self,
        *,
        base_url: str,
        org_id: str,
        api_key: str,
        client_id: str,
        timeout: float = 15.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.org_id = org_id
        self.api_key = api_key
        self.client_id = client_id
        self.timeout = timeout
        self.portal_base = f"{self.base_url}/orgs/{self.org_id}/portal" if self.org_id else ""
        self._lumo: Optional[LumoAuth] = (
            LumoAuth(
                base_url=self.base_url,
                org_id=self.org_id,
                api_key=self.api_key,
                timeout=timeout,
            )
            if self.org_id and self.api_key
            else None
        )

    @property
    def configured(self) -> bool:
        return self._lumo is not None

    def _require_client(self) -> LumoAuth:
        if self._lumo is None:
            raise RuntimeError(
                "LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY must be set before calling LumoAuth."
            )
        return self._lumo

    # ── Zanzibar check (`POST /api/v1/authz/zanzibar/check`) ───────────

    def zanzibar_check(
        self,
        obj: str,
        relation: str,
        subject: str,
        trace: Optional[TraceRecorder] = None,
        *,
        title: Optional[str] = None,
    ) -> Tuple[bool, Dict[str, Any]]:
        lumo = self._require_client()
        url = f"{self.base_url}/api/v1/authz/zanzibar/check"
        step_title = title or f"Check Zanzibar relation {obj}#{relation} for {subject}"
        t0 = time.monotonic()
        try:
            result = lumo.zanzibar.check_detailed(obj, relation, subject)
            elapsed = int((time.monotonic() - t0) * 1000)
            allowed = bool(result.get("allowed", False))
            if trace is not None:
                trace.add(
                    title=step_title,
                    method="POST",
                    url=url,
                    status=200,
                    state="done",
                    note=(
                        f"LumoAuth evaluated {obj}#{relation}@{subject} -> "
                        f"{'allowed' if allowed else 'denied'}."
                    ),
                    docs_href=DOCS_ZANZIBAR,
                    payload={"object": obj, "relation": relation, "subject": subject, "allowed": allowed},
                    elapsed_ms=elapsed,
                )
            return allowed, result
        except LumoAuthApiError as exc:
            elapsed = int((time.monotonic() - t0) * 1000)
            if trace is not None:
                trace.add(
                    title=step_title,
                    method="POST",
                    url=url,
                    status=exc.status_code,
                    state="failed",
                    note="LumoAuth rejected the Zanzibar check request.",
                    error=exc.message,
                    docs_href=DOCS_ZANZIBAR,
                    elapsed_ms=elapsed,
                )
            raise
        except LumoAuthError as exc:
            elapsed = int((time.monotonic() - t0) * 1000)
            if trace is not None:
                trace.add(
                    title=step_title,
                    method="POST",
                    url=url,
                    status=None,
                    state="failed",
                    note="Could not reach LumoAuth for Zanzibar check.",
                    error=exc.message,
                    docs_href=DOCS_ZANZIBAR,
                    elapsed_ms=elapsed,
                )
            raise

    # ── Zanzibar expand (`POST /api/v1/authz/zanzibar/expand`) ─────────

    def zanzibar_expand(
        self,
        obj: str,
        relation: str,
        trace: Optional[TraceRecorder] = None,
        *,
        title: Optional[str] = None,
    ) -> Dict[str, Any]:
        lumo = self._require_client()
        url = f"{self.base_url}/api/v1/authz/zanzibar/expand"
        step_title = title or f"Expand userset tree for {obj}#{relation}"
        t0 = time.monotonic()
        try:
            tree = lumo.zanzibar.expand(obj, relation)
            elapsed = int((time.monotonic() - t0) * 1000)
            subjects = collect_tree_subjects(tree)
            if trace is not None:
                trace.add(
                    title=step_title,
                    method="POST",
                    url=url,
                    status=200,
                    state="done",
                    note=(
                        f"Returned the {tree.get('type', 'leaf')} userset tree with "
                        f"{len(subjects)} leaf subject(s): {', '.join(subjects) or 'none'}."
                    ),
                    docs_href=f"{DOCS_ZANZIBAR}#expand-who-has-this-relation",
                    payload={"object": obj, "relation": relation, "leafSubjects": subjects},
                    elapsed_ms=elapsed,
                )
            return tree
        except LumoAuthApiError as exc:
            elapsed = int((time.monotonic() - t0) * 1000)
            if trace is not None:
                trace.add(
                    title=step_title,
                    method="POST",
                    url=url,
                    status=exc.status_code,
                    state="failed",
                    note="Expand requires an API key with authz:check created by an admin holding policies.view.",
                    error=exc.message,
                    docs_href=f"{DOCS_ZANZIBAR}#expand-who-has-this-relation",
                    elapsed_ms=elapsed,
                )
            raise

    def expand_with_usersets(
        self,
        obj: str,
        relation: str,
        trace: Optional[TraceRecorder] = None,
    ) -> Tuple[Dict[str, Any], Dict[str, List[str]]]:
        """Expands `object#relation`, then also expands each userset leaf (e.g. `group:design-team#member`).

        LumoAuth's `expand` returns userset references as-is (Zanzibar semantics).
        Following each `namespace:id#rel` leaf one hop further lets the UI draw
        the full chain from a person through their group to the document.
        """
        tree = self.zanzibar_expand(obj, relation, trace)
        group_expansions: Dict[str, List[str]] = {}
        for leaf in collect_tree_subjects(tree):
            if "#" not in leaf:
                continue
            userset_obj, userset_rel = leaf.split("#", 1)
            try:
                sub_tree = self.zanzibar_expand(
                    userset_obj,
                    userset_rel,
                    trace,
                    title=f"Expand userset members for {leaf}",
                )
                group_expansions[leaf] = collect_tree_subjects(sub_tree)
            except LumoAuthError:
                group_expansions[leaf] = []
        return tree, group_expansions

    # ── AuthZEN 1.0 evaluation (`POST /api/v1/authz/v1/evaluation`) ────

    def authzen_evaluate(
        self,
        *,
        subject_id: str,
        action: str,
        resource_type: str,
        resource_id: str,
        trace: Optional[TraceRecorder] = None,
    ) -> Dict[str, Any]:
        self._require_client()
        url = f"{self.base_url}/api/v1/authz/v1/evaluation"
        body = {
            "subject": {"type": "user", "id": subject_id},
            "action": {"name": action},
            "resource": {"type": resource_type, "id": resource_id},
        }
        t0 = time.monotonic()
        with httpx.Client(timeout=self.timeout) as http:
            resp = http.post(
                url,
                headers={"X-API-Key": self.api_key, "Content-Type": "application/json"},
                json=body,
            )
        elapsed = int((time.monotonic() - t0) * 1000)
        data = resp.json() if resp.content else {}
        if not resp.is_success:
            if trace is not None:
                trace.add(
                    title=f"AuthZEN 1.0 evaluation ({resource_type}:{resource_id}#{action})",
                    method="POST",
                    url=url,
                    status=resp.status_code,
                    state="failed",
                    note="AuthZEN evaluation returned an error.",
                    error=str(data.get("error") or resp.text),
                    docs_href=DOCS_AUTHZEN,
                    elapsed_ms=elapsed,
                )
            resp.raise_for_status()

        decision = bool(data.get("decision", False))
        if trace is not None:
            trace.add(
                title=f"AuthZEN 1.0 evaluation ({resource_type}:{resource_id}#{action})",
                method="POST",
                url=url,
                status=resp.status_code,
                state="done",
                note=(
                    f"OpenID AuthZEN PDP evaluated user:{subject_id} -> {action} on "
                    f"{resource_type}:{resource_id}: decision={decision}."
                ),
                docs_href=DOCS_AUTHZEN,
                payload={"request": body, "response": data},
                elapsed_ms=elapsed,
            )
        return data

    # ── AuthZEN 1.0 batch evaluations (`POST /api/v1/authz/v1/evaluations`)

    def authzen_evaluations(
        self,
        *,
        evaluations: List[Dict[str, Any]],
        defaults: Optional[Dict[str, Any]] = None,
        trace: Optional[TraceRecorder] = None,
        title: str = "AuthZEN 1.0 batch evaluation",
    ) -> List[Dict[str, Any]]:
        self._require_client()
        url = f"{self.base_url}/api/v1/authz/v1/evaluations"
        body: Dict[str, Any] = {"evaluations": evaluations}
        if defaults:
            body.update(defaults)
        t0 = time.monotonic()
        with httpx.Client(timeout=self.timeout) as http:
            resp = http.post(
                url,
                headers={"X-API-Key": self.api_key, "Content-Type": "application/json"},
                json=body,
            )
        elapsed = int((time.monotonic() - t0) * 1000)
        data = resp.json() if resp.content else {}
        if not resp.is_success:
            if trace is not None:
                trace.add(
                    title=title,
                    method="POST",
                    url=url,
                    status=resp.status_code,
                    state="failed",
                    note="AuthZEN batch evaluation returned an error.",
                    error=str(data.get("error") or resp.text),
                    docs_href=DOCS_AUTHZEN,
                    elapsed_ms=elapsed,
                )
            resp.raise_for_status()

        results = data.get("evaluations") or []
        allowed_count = sum(1 for item in results if item.get("decision") is True)
        if trace is not None:
            trace.add(
                title=title,
                method="POST",
                url=url,
                status=resp.status_code,
                state="done",
                note=(
                    f"Boxcarred {len(evaluations)} AuthZEN checks in one request: "
                    f"{allowed_count} allowed, {len(results) - allowed_count} denied."
                ),
                docs_href=DOCS_AUTHZEN,
                payload={"count": len(evaluations), "allowedCount": allowed_count},
                elapsed_ms=elapsed,
            )
        return results

    # ── RBAC permission check (`POST /api/v1/authz/check`) ─────────────

    def rbac_permission_check(
        self,
        permission: str,
        user_id: str,
        trace: Optional[TraceRecorder] = None,
    ) -> bool:
        lumo = self._require_client()
        url = f"{self.base_url}/api/v1/authz/check"
        t0 = time.monotonic()
        try:
            detail = lumo.permissions.check_detailed(permission, user_id=user_id)
            elapsed = int((time.monotonic() - t0) * 1000)
            allowed = bool(detail.get("allowed", False))
            if trace is not None:
                trace.add(
                    title=f"Check RBAC permission {permission} (via groups/roles)",
                    method="POST",
                    url=url,
                    status=200,
                    state="done",
                    note=(
                        f"POST /api/v1/authz/check for user {user_id}: "
                        f"{'allowed' if allowed else 'denied'}."
                    ),
                    docs_href=DOCS_CHECK,
                    payload={"permission": permission, "subjectId": user_id, "allowed": allowed},
                    elapsed_ms=elapsed,
                )
            return allowed
        except LumoAuthApiError as exc:
            elapsed = int((time.monotonic() - t0) * 1000)
            if trace is not None:
                trace.add(
                    title=f"Check RBAC permission {permission}",
                    method="POST",
                    url=url,
                    status=exc.status_code,
                    state="failed",
                    note="Permission check returned an error.",
                    error=exc.message,
                    docs_href=DOCS_CHECK,
                    elapsed_ms=elapsed,
                )
            raise

    # ── Guest magic-link invite (`POST /orgs/{orgId}/api/v1/oauth/magic-link`)

    def send_guest_magic_link(
        self,
        *,
        email: str,
        return_to: str,
        trace: Optional[TraceRecorder] = None,
    ) -> Dict[str, Any]:
        if not self.org_id or not self.client_id:
            raise RuntimeError("LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID are required for magic links.")
        url = f"{self.base_url}/orgs/{self.org_id}/api/v1/oauth/magic-link"
        body = {
            "email": email,
            "client_id": self.client_id,
            "return_to": return_to,
        }
        t0 = time.monotonic()
        with httpx.Client(timeout=self.timeout) as http:
            resp = http.post(
                url,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
                json=body,
            )
        elapsed = int((time.monotonic() - t0) * 1000)
        data = resp.json() if resp.content else {}
        if not resp.is_success:
            if trace is not None:
                trace.add(
                    title=f"Send magic-link sign-in email to {email}",
                    method="POST",
                    url=url,
                    status=resp.status_code,
                    state="failed",
                    note="LumoAuth refused the magic-link request. Ensure Magic link login is enabled.",
                    error=str(data.get("message") or data.get("error") or resp.text),
                    docs_href=DOCS_MAGIC_LINK,
                    elapsed_ms=elapsed,
                )
            resp.raise_for_status()

        if trace is not None:
            trace.add(
                title=f"Send magic-link sign-in email to {email}",
                method="POST",
                url=url,
                status=resp.status_code,
                state="done",
                note=(
                    "LumoAuth accepted the single-use sign-in link request and will redirect "
                    f"the guest back to {return_to} after confirmation."
                ),
                docs_href=DOCS_MAGIC_LINK,
                payload={"email": email, "return_to": return_to, "status": data.get("status")},
                elapsed_ms=elapsed,
            )
        return data

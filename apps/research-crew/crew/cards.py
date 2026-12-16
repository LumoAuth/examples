"""A2A agent card discovery, signature verification, and structured flow tracing."""

from __future__ import annotations

import base64
import copy
import json
from dataclasses import dataclass, field
from typing import Any

import requests
from lumoauth import LumoAuthAgent

DOCS_BASE = "https://docs.lumoauth.dev"


def decode_jwt_parts(token: str | None) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Decode JWT header and payload segments for display (no signature check).

    Raw token strings and secrets are never logged; callers only inspect safe
    claim fields such as `iss`, `sub`, `act`, `aud`, `scope`, and `exp`.
    """
    if not token or token.count(".") != 2:
        return None, None
    try:
        header_b64, payload_b64, _ = token.split(".")
        header = json.loads(_b64url_decode(header_b64))
        payload = json.loads(_b64url_decode(payload_b64))
        return header, payload
    except Exception:
        return None, None


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def token_summary(title: str, token: str | None, *, verified: bool = False) -> dict[str, Any] | None:
    """Build a JSON-serializable summary of decoded JWT header and claims."""
    header, payload = decode_jwt_parts(token)
    if not header or not payload:
        return None
    return {
        "title": title,
        "verified": verified,
        "header": header,
        "payload": payload,
    }


def format_safe_claims(token: str | None) -> str:
    """Summarize safe claims of a JWT for terminal output without printing the raw token."""
    _, payload = decode_jwt_parts(token)
    if not payload:
        return "opaque"
    actors: list[str] = []
    act = payload.get("act")
    while isinstance(act, dict):
        if act.get("sub"):
            actors.append(str(act["sub"]))
        act = act.get("act")
    return (
        f"sub={payload.get('sub')} "
        f"act={' <- '.join(actors) if actors else 'none'} "
        f"aud={payload.get('aud')} "
        f"scope={payload.get('scope')}"
    )


@dataclass
class FlowTracer:
    """Records structured 'How this works' steps and prints concise terminal traces."""

    steps: list[dict[str, Any]] = field(default_factory=list)

    def record(
        self,
        step_id: str,
        title: str,
        *,
        state: str = "done",
        method: str | None = None,
        url: str | None = None,
        status: int | None = None,
        note: str | None = None,
        error: str | None = None,
        token: str | None = None,
        token_title: str = "Delegated access token",
        docs_path: str | None = None,
    ) -> dict[str, Any]:
        docs_href = f"{DOCS_BASE}/{docs_path.lstrip('/')}" if docs_path else None
        step: dict[str, Any] = {
            "id": step_id,
            "title": title,
            "state": state,
        }
        if method and url:
            step["request"] = {"method": method, "url": url}
        if status is not None:
            step["status"] = status
        if note:
            step["note"] = note
        if error:
            step["error"] = error
        if token:
            summary = token_summary(token_title, token, verified=False)
            if summary:
                step["tokenClaims"] = summary
        if docs_href:
            step["docsHref"] = docs_href

        self.steps.append(step)

        # Print structured terminal line (never includes raw secrets or raw JWTs).
        marker = {"done": "OK", "failed": "FAIL", "active": "...", "pending": "-"}.get(state, "*")
        req_str = f" [{method} {url} -> {status}]" if method and url else ""
        print(f"[how-this-works] {marker} {title}{req_str}")
        if note:
            print(f"    note: {note}")
        if error:
            print(f"    error: {error}")
        if token:
            print(f"    claims: {format_safe_claims(token)}")
        if docs_href:
            print(f"    docs: {docs_href}")
        return step


def fetch_published_directory(base_url: str, org_id: str, timeout: int = 10) -> dict[str, Any] | None:
    """Read the organization's public A2A agent card directory."""
    endpoint = f"{base_url.rstrip('/')}/orgs/{org_id}/.well-known/agent.json"
    response = requests.get(endpoint, headers={"Accept": "application/json"}, timeout=timeout)
    if response.status_code != 200:
        return None
    return response.json()


def fetch_agent_card(base_url: str, org_id: str, agent_id: str, timeout: int = 10) -> tuple[int, dict[str, Any] | None]:
    """Read one agent's signed A2A agent card (public endpoint; 404 when unpublished)."""
    endpoint = f"{base_url.rstrip('/')}/orgs/{org_id}/api/v1/agents/{agent_id}/agent-card"
    response = requests.get(endpoint, headers={"Accept": "application/json"}, timeout=timeout)
    if response.status_code != 200:
        return response.status_code, None
    return response.status_code, response.json()


def verify_agent_card(
    coordinator: LumoAuthAgent,
    card: dict[str, Any],
    timeout: int = 10,
) -> tuple[int, dict[str, Any]]:
    """Ask LumoAuth to verify the cryptographic signature of an A2A agent card."""
    coordinator.ensure_authenticated()
    endpoint = f"{coordinator.base_url.rstrip('/')}/orgs/{coordinator.org_id}/api/v1/agents/agent-card/verify"
    response = requests.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {coordinator.access_token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        json=card,
        timeout=timeout,
    )
    try:
        payload = response.json()
    except Exception:
        payload = {"valid": False, "error": response.text}
    return response.status_code, payload


def verify_specialist_cards(
    coordinator: LumoAuthAgent,
    specialists: list[dict[str, str]],
    tracer: FlowTracer,
) -> list[dict[str, Any]]:
    """Verify every specialist agent's signed A2A card before handing over work.

    You publish the card of each agent in the LumoAuth portal. For a card that is
    not published (HTTP 404), this helper records the portal link, and the run
    goes on. A card with a wrong signature ends the run.
    """
    base_url = coordinator.base_url.rstrip("/")
    org_id = coordinator.org_id
    results: list[dict[str, Any]] = []

    directory = fetch_published_directory(base_url, org_id)
    published_count = len((directory or {}).get("agents", [])) if isinstance(directory, dict) else 0
    tracer.record(
        "cards-directory",
        "Coordinator reads published A2A agent directory",
        state="done",
        method="GET",
        url=f"/orgs/{org_id}/.well-known/agent.json",
        status=200 if directory is not None else 404,
        note=f"Found {published_count} published agent card(s) in the organization directory.",
        docs_path="agents/registry",
    )

    for spec in specialists:
        agent_id = spec["id"]
        name = spec["name"]
        key = spec["key"]
        card_path = f"/orgs/{org_id}/api/v1/agents/{agent_id}/agent-card"
        fetch_status, card = fetch_agent_card(base_url, org_id, agent_id)

        if fetch_status != 200 or not card:
            portal_url = f"{base_url}/orgs/{org_id}/portal/agents"
            tracer.record(
                f"card-{key}",
                f"Check A2A agent card for {name}",
                state="pending",
                method="GET",
                url=card_path,
                status=fetch_status,
                note=(
                    f"Card is not published yet (HTTP {fetch_status}). "
                    f"Open the agent in {portal_url} and publish the card in the section A2A agent card."
                ),
                docs_path="agents/registry",
            )
            results.append(
                {
                    "key": key,
                    "id": agent_id,
                    "name": name,
                    "cardStatus": "unpublished",
                    "cardSigner": "",
                    "portalUrl": portal_url,
                }
            )
            continue

        verify_status, verdict = verify_agent_card(coordinator, card)
        is_valid = verify_status == 200 and bool(verdict.get("valid"))
        signer_kid = (verdict.get("signer") or {}).get("kid", "")

        # Run a quick tamper check on the first verified card to confirm rejection.
        tamper_rejected = False
        if is_valid and len(results) == 0:
            tampered = copy.deepcopy(card)
            tampered["url"] = "https://tampered.northwind.example.com/a2a"
            _, tamper_verdict = verify_agent_card(coordinator, tampered)
            tamper_rejected = not bool(tamper_verdict.get("valid"))

        note = (
            f"Verified A2A signature with key {signer_kid}."
            + (" Tampered copy rejected as expected." if tamper_rejected else "")
            if is_valid
            else None
        )
        tracer.record(
            f"card-{key}",
            f"Coordinator verifies signed A2A card for {name}",
            state="done" if is_valid else "failed",
            method="POST",
            url=f"/orgs/{org_id}/api/v1/agents/agent-card/verify",
            status=verify_status,
            note=note,
            error=None if is_valid else str(verdict.get("error", "Signature verification failed")),
            docs_path="agents/registry",
        )
        results.append(
            {
                "key": key,
                "id": agent_id,
                "name": name,
                "cardStatus": "verified" if is_valid else "invalid",
                "cardSigner": signer_kid,
                "skills": [s.get("id") for s in card.get("skills", []) if isinstance(s, dict)],
                "tamperRejected": tamper_rejected,
            }
        )

    return results

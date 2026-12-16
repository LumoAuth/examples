"""Structured 'How this works' flow tracer for Haven (CLI + dashboard UI).

Records every LumoAuth and MCP step with its HTTP method, path, status code,
decoded JWT claims (never raw secrets or full tokens in CLI logs), and the
matching https://docs.lumoauth.dev/ reference link.
"""

from __future__ import annotations

import base64
import json
import sys
from dataclasses import dataclass, field
from typing import Any

DOCS_BASE = "https://docs.lumoauth.dev"

SAFE_CLAIM_KEYS = (
    "iss",
    "sub",
    "act",
    "aud",
    "scope",
    "client_id",
    "authorization_details",
    "cnf",
    "iat",
    "exp",
)


def decode_jwt_claims(token: str | None) -> dict[str, Any] | None:
    """Decode JWT header and safe payload claims for display without verifying signature."""
    if not token or token.count(".") != 2:
        return None
    try:
        header_b64, payload_b64, _ = token.strip().split(".")
        header = json.loads(base64.urlsafe_b64decode(header_b64 + "=" * (-len(header_b64) % 4)))
        payload = json.loads(base64.urlsafe_b64decode(payload_b64 + "=" * (-len(payload_b64) % 4)))
    except Exception:
        return None
    if not isinstance(header, dict) or not isinstance(payload, dict):
        return None
    # An approval token carries its details inside `permissions`.
    permissions = payload.get("permissions")
    if isinstance(permissions, dict):
        payload = {**{k: permissions[k] for k in ("act", "authorization_details") if k in permissions}, **payload}
    summary = {k: payload[k] for k in SAFE_CLAIM_KEYS if k in payload}
    return {"header": header, "payload": summary}


@dataclass
class FlowStep:
    """One recorded protocol step compatible with the web HowThisWorks panel."""

    id: str
    title: str
    state: str  # "pending" | "active" | "done" | "failed"
    method: str | None = None
    url: str | None = None
    status: int | None = None
    note: str | None = None
    error: str | None = None
    decoded_claims: dict[str, Any] | None = None
    docs_path: str | None = None

    def to_ui_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": self.id,
            "title": self.title,
            "state": self.state,
        }
        if self.method and self.url:
            payload["request"] = {"method": self.method, "url": self.url}
        if self.status is not None:
            payload["status"] = self.status
        if self.note:
            payload["note"] = self.note
        if self.error:
            payload["error"] = self.error
        if self.decoded_claims:
            # The dashboard shows claims. The token itself never leaves this service.
            payload["claims"] = self.decoded_claims
        if self.docs_path:
            payload["docsHref"] = f"{DOCS_BASE}/{self.docs_path.lstrip('/')}"
        return payload


@dataclass
class FlowTracer:
    """Collects ordered protocol steps and optionally prints safe CLI traces."""

    trace_id: str | None = None
    echo_cli: bool = False
    steps: list[FlowStep] = field(default_factory=list)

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
        docs_path: str | None = None,
    ) -> FlowStep:
        decoded = decode_jwt_claims(token) if token else None
        step = FlowStep(
            id=step_id,
            title=title,
            state=state,
            method=method,
            url=url,
            status=status,
            note=note,
            error=error,
            decoded_claims=decoded,
            docs_path=docs_path,
        )
        self.steps.append(step)
        if self.echo_cli:
            self._print_cli(len(self.steps), step)
        return step

    def _print_cli(self, index: int, step: FlowStep) -> None:
        marker = {"done": "OK", "failed": "ERR", "active": "...", "pending": "WAIT"}.get(
            step.state, step.state.upper()
        )
        req = f" [{step.method} {step.url}]" if step.method and step.url else ""
        code = f" -> HTTP {step.status}" if step.status is not None else ""
        print(f"[{index}] ({marker}) {step.title}{req}{code}", file=sys.stderr)
        if step.note:
            print(f"    note: {step.note}", file=sys.stderr)
        if step.error:
            print(f"    error: {step.error}", file=sys.stderr)
        if step.decoded_claims:
            # Never log raw tokens or secrets: only print decoded non-secret claims.
            print(
                f"    claims: {json.dumps(step.decoded_claims['payload'], separators=(',', ':'))}",
                file=sys.stderr,
            )
        if step.docs_path:
            print(f"    docs: {DOCS_BASE}/{step.docs_path.lstrip('/')}", file=sys.stderr)

    def take_ui_list(self) -> list[dict[str, Any]]:
        """Return the steps recorded since the last call."""
        steps, self.steps = self.steps, []
        return [step.to_ui_dict() for step in steps]

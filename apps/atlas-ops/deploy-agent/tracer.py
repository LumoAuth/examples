"""Structured 'How this works' flow tracer for the Atlas Ops deploy agent.

Logs each HTTP step, safe decoded JWT claims (never raw tokens or secrets),
and the matching LumoAuth documentation URL.
"""

from __future__ import annotations

import base64
import json
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

SAFE_CLAIMS = (
    "iss",
    "sub",
    "aud",
    "scope",
    "client_id",
    "exp",
    "iat",
    "jti",
    "cnf",
    "act",
    "jit",
    "jit_request_id",
)


def inspect_safe_jwt_claims(token: str) -> Optional[Dict[str, Any]]:
    """Decode a JWT header and safe claims for trace logs without exposing raw tokens."""
    parts = token.strip().split(".")
    if len(parts) != 3:
        return None
    try:
        header = json.loads(_b64url_decode(parts[0]))
        payload = json.loads(_b64url_decode(parts[1]))
    except Exception:
        return None

    safe_payload: Dict[str, Any] = {k: payload[k] for k in SAFE_CLAIMS if k in payload}
    if isinstance(payload.get("permissions"), dict):
        perms = payload["permissions"]
        safe_payload["permissions"] = {
            k: perms[k]
            for k in ("agent_id", "authorization_details", "act")
            if k in perms
        }
    return {
        "header": {k: header.get(k) for k in ("alg", "typ", "kid") if k in header},
        "payload": safe_payload,
    }


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


@dataclass
class TraceStep:
    step: int
    title: str
    note: str
    docs_href: str
    method: Optional[str] = None
    url: Optional[str] = None
    status: Optional[int] = None
    claims: Optional[Dict[str, Any]] = None


@dataclass
class FlowTracer:
    steps: List[TraceStep] = field(default_factory=list)

    def record(
        self,
        *,
        title: str,
        note: str,
        docs_href: str,
        method: Optional[str] = None,
        url: Optional[str] = None,
        status: Optional[int] = None,
        token: Optional[str] = None,
    ) -> TraceStep:
        claims = inspect_safe_jwt_claims(token) if token else None
        entry = TraceStep(
            step=len(self.steps) + 1,
            title=title,
            note=note,
            docs_href=docs_href,
            method=method,
            url=url,
            status=status,
            claims=claims,
        )
        self.steps.append(entry)

        req = f" [{method} {url}" + (f" -> {status}]" if status is not None else "]") if method and url else ""
        print(f"\n[How this works #{entry.step}] {entry.title}{req}")
        print(f"  Note: {entry.note}")
        if entry.claims:
            print(f"  Decoded token claims: {json.dumps(entry.claims)}")
        print(f"  Docs: {entry.docs_href}")
        return entry

    def to_dicts(self) -> List[Dict[str, Any]]:
        return [
            {
                "step": s.step,
                "title": s.title,
                "method": s.method,
                "url": s.url,
                "status": s.status,
                "note": s.note,
                "claims": s.claims,
                "docs_href": s.docs_href,
            }
            for s in self.steps
        ]

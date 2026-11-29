"""Structured "How this works" CLI flow tracer for the Wire Desk agent.

Modeled on LumoAuth's `HowThisWorks` FlowStep panel: records every HTTP request,
response status, decoded JWT header and payload claims (never raw tokens or
secrets), W3C trace ID, and the corresponding `https://docs.lumoauth.dev/...` link.
"""

from __future__ import annotations

import base64
import json
import time
from typing import Any

from opentelemetry import trace as otel_trace

BADGES = {
    "pending": "[ ]",
    "active": "[~]",
    "done": "[ok]",
    "failed": "[x]",
}


def current_trace_context() -> tuple[str | None, str | None]:
    """Return `(traceparent, trace_id)` from the active OpenTelemetry span."""
    span = otel_trace.get_current_span()
    ctx = span.get_span_context() if span else None
    if not ctx or not ctx.is_valid:
        return None, None
    trace_id = f"{ctx.trace_id:032x}"
    span_id = f"{ctx.span_id:016x}"
    flags = f"{int(ctx.trace_flags):02x}"
    return f"00-{trace_id}-{span_id}-{flags}", trace_id


def _decode_b64url_json(segment: str) -> dict[str, Any]:
    padded = segment + "=" * (-len(segment) % 4)
    return json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))


def inspect_jwt(token: str) -> dict[str, Any] | None:
    """Decode JWT header and safe claims without printing raw token bytes."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    try:
        header = _decode_b64url_json(parts[0])
        payload = _decode_b64url_json(parts[1])
    except Exception:
        return None

    now = int(time.time())
    exp = payload.get("exp")
    expires_in = max(0, int(exp) - now) if isinstance(exp, (int, float)) else None

    safe_header: dict[str, Any] = {
        k: header[k] for k in ("alg", "typ", "kid") if k in header
    }
    if isinstance(header.get("jwk"), dict):
        jwk = header["jwk"]
        safe_header["jwk"] = {k: jwk[k] for k in ("kty", "crv") if k in jwk}

    claim_keys = (
        "iss",
        "sub",
        "aud",
        "client_id",
        "scope",
        "is_agent",
        "capabilities",
        "cnf",
        "act",
        "jit",
        "task_id",
        "htm",
        "htu",
        "ath",
        "jti",
    )
    claims: dict[str, Any] = {k: payload[k] for k in claim_keys if k in payload}
    if expires_in is not None:
        claims["expires_in_seconds"] = expires_in

    if isinstance(payload.get("permissions"), dict):
        perms = payload["permissions"]
        claims["permissions"] = {
            k: perms[k]
            for k in ("agent_id", "task_id", "jit_request_id", "authorization_details", "act")
            if k in perms
        }
    elif isinstance(payload.get("authorization_details"), list):
        claims["authorization_details"] = payload["authorization_details"]

    return {
        "redacted": f"{token[:10]}…[redacted]",
        "header": safe_header,
        "claims": claims,
    }


class FlowTracer:
    """Records and displays each LumoAuth step of a Wire Desk run."""

    def __init__(self, title: str, *, as_json: bool = False) -> None:
        self.title = title
        self.as_json = as_json
        self.steps: list[dict[str, Any]] = []
        if not self.as_json:
            print(f"\n=== {self.title} ===\n", flush=True)

    def record(
        self,
        *,
        step_id: str,
        title: str,
        state: str = "done",
        request: dict[str, str] | None = None,
        status: int | None = None,
        note: str | None = None,
        error: str | None = None,
        token: str | None = None,
        dpop_proof: str | None = None,
        trace_id: str | None = None,
        data: dict[str, Any] | None = None,
        docs_href: str | None = None,
    ) -> dict[str, Any]:
        entry: dict[str, Any] = {
            "number": len(self.steps) + 1,
            "id": step_id,
            "title": title,
            "state": state,
        }
        if request:
            entry["request"] = request
        if status is not None:
            entry["status"] = status
        if trace_id:
            entry["traceId"] = trace_id
        if note:
            entry["note"] = note
        if error:
            entry["error"] = error
        if token:
            entry["token"] = inspect_jwt(token)
        if dpop_proof:
            entry["dpopProof"] = inspect_jwt(dpop_proof)
        if data is not None:
            entry["data"] = data
        if docs_href:
            entry["docsHref"] = docs_href

        self.steps.append(entry)
        if not self.as_json:
            self._print_step(entry)
        return entry

    def _print_step(self, entry: dict[str, Any]) -> None:
        icon = BADGES.get(entry["state"], "[ ]")
        print(f"{icon} {entry['number']}. {entry['title']}", flush=True)
        if "request" in entry:
            req = entry["request"]
            suffix = f" -> HTTP {entry['status']}" if "status" in entry else ""
            print(f"    Request: {req['method']} {req['url']}{suffix}", flush=True)
        if "traceId" in entry:
            print(f"    Trace:   {entry['traceId']}", flush=True)
        if "note" in entry:
            print(f"    Note:    {entry['note']}", flush=True)
        if "error" in entry:
            print(f"    Outcome: {entry['error']}", flush=True)
        if entry.get("token"):
            tok = entry["token"]
            print(f"    Token ({tok['redacted']}):", flush=True)
            print(f"      header: {json.dumps(tok['header'])}", flush=True)
            print(f"      claims: {json.dumps(tok['claims'])}", flush=True)
        if entry.get("dpopProof"):
            proof = entry["dpopProof"]
            print(f"    DPoP proof ({proof['redacted']}):", flush=True)
            print(f"      header: {json.dumps(proof['header'])}", flush=True)
            print(f"      claims: {json.dumps(proof['claims'])}", flush=True)
        if "data" in entry:
            print(f"    Details: {json.dumps(entry['data'])}", flush=True)
        if "docsHref" in entry:
            print(f"    Docs:    {entry['docsHref']}", flush=True)
        print(flush=True)

    def finish(self) -> None:
        if self.as_json:
            print(json.dumps({"title": self.title, "steps": self.steps}, indent=2), flush=True)

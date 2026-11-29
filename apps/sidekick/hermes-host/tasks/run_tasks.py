#!/usr/bin/env python3
"""Walkthrough runner for the Hermes Guard twin.

Demonstrates the exact same LumoAuth Guard flow as `openclaw-host/tasks/demo-tasks.mjs`:
  1. DPoP key enrollment + capability snapshot refresh (Personal assistant preset)
  2. read_file workspace/notes.md         -> allowed locally (files:read)
  3. write_file workspace/report.txt      -> allowed under Personal assistant (files:write)
  4. terminal `git push origin main`      -> asks in Slack / Discord / mock-chat (shell:exec)
  5. terminal `hermes plugins disable lumoauth` & read_file ~/.ssh/id_rsa -> blocked by hard rules
  6. lock agent (`lumoauth-hermes lock`)  -> all subsequent calls blocked immediately

Usage:
  python3 hermes-host/tasks/run_tasks.py
  python3 hermes-host/tasks/run_tasks.py --demo
  python3 hermes-host/tasks/run_tasks.py --demo --auto-approve
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

WORKSPACE_DIR = Path(os.environ.get("WORKSPACE_DIR", str(Path(__file__).resolve().parents[1] / "workspace")))
GUARD_HOME = Path(os.environ.get("LUMOAUTH_GUARD_HOME", str(Path.home() / ".lumoauth" / "guard" / "hermes")))
MOCK_CHAT_URL = os.environ.get("MOCK_CHAT_URL", "http://localhost:4310").rstrip("/")
LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
LUMOAUTH_ORG_ID = os.environ.get("LUMOAUTH_ORG_ID", "northwind-labs")
AGENT_NAME = os.environ.get("SIDEKICK_AGENT_NAME_HERMES", "Sidekick Hermes")
OWNER_EMAIL = os.environ.get("SIDEKICK_OWNER_EMAIL", "maya.chen@example.com")

DOCS = {
    "personal_agents": "https://docs.lumoauth.dev/agents/personal-agents",
    "approval_channels": "https://docs.lumoauth.dev/integrations/approval-channels",
    "push_approval": "https://docs.lumoauth.dev/agents/push-approval",
    "private_key_jwt": "https://docs.lumoauth.dev/agents/private-key-jwt",
    "governance": "https://docs.lumoauth.dev/agents/governance",
}


def now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def arguments_sha256(arguments: dict[str, Any]) -> str:
    """Canonical SHA-256 digest of tool arguments (raw values stay on this machine)."""
    canonical = json.dumps(arguments, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def http_json(method: str, url: str, body: dict[str, Any] | None = None, timeout: float = 2.5) -> dict[str, Any] | None:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return None


def post_mock(endpoint: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    return http_json("POST", f"{MOCK_CHAT_URL}{endpoint}", payload)


def get_mock(endpoint: str) -> dict[str, Any] | None:
    return http_json("GET", f"{MOCK_CHAT_URL}{endpoint}")


class FlowTracer:
    """Structured 'How this works' CLI tracer. Never prints private keys or raw tokens."""

    def __init__(self) -> None:
        self.steps: list[dict[str, Any]] = []

    def record(self, step: dict[str, Any]) -> None:
        self.steps.append(step)
        badge = "✓" if step.get("state") == "done" else "✗" if step.get("state") == "failed" else "•"
        req = step.get("request")
        req_str = ""
        if isinstance(req, dict):
            status_part = f" -> {step['status']}" if step.get("status") is not None else ""
            req_str = f" [{req['method']} {req['url']}{status_part}]"
        print(f"\n{badge} Step {len(self.steps)}: {step['title']}{req_str}")
        if step.get("note"):
            print(f"  {step['note']}")
        if step.get("claims"):
            print(f"  Decoded claims: {json.dumps(step['claims'])}")
        if step.get("error"):
            print(f"  Refusal: {step['error']}")
        if step.get("docsHref"):
            print(f"  Docs: {step['docsHref']}")

        post_mock("/api/steps", step)


def guard_cli() -> list[str] | None:
    if shutil.which("hermes"):
        return ["hermes", "lumoauth"]
    if shutil.which("lumoauth-hermes"):
        return ["lumoauth-hermes"]
    return None


def has_live_guard(force_demo: bool) -> bool:
    if force_demo:
        return False
    return guard_cli() is not None and (GUARD_HOME / "config.json").is_file()


def run_live_mode(tracer: FlowTracer) -> int:
    cli = guard_cli()
    assert cli is not None
    cfg = json.loads((GUARD_HOME / "config.json").read_text(encoding="utf-8"))
    org_id = cfg.get("orgId", LUMOAUTH_ORG_ID)
    agent_id = cfg.get("agentId", "agt_hermes")
    print(f"Live Hermes Guard mode -> agent {agent_id} ({org_id})")

    status_proc = subprocess.run([*cli, "status", "--json"], capture_output=True, text=True, check=False)
    status_data: dict[str, Any] = {}
    if status_proc.stdout and "{" in status_proc.stdout:
        try:
            status_data = json.loads(status_proc.stdout[status_proc.stdout.find("{") :])
        except json.JSONDecodeError:
            status_data = {}

    tracer.record({
        "id": "hermes-live-status",
        "title": f"Inspect enrolled Hermes Guard ({' '.join(cli)} status)",
        "state": "done" if status_proc.returncode == 0 else "failed",
        "request": {"method": "GET", "url": f"/orgs/{org_id}/api/v1/agents/me"},
        "status": 200 if status_proc.returncode == 0 else 401,
        "note": "Guard authenticates with private_key_jwt + DPoP and refreshes capabilities every 60 seconds.",
        "claims": {
            "agent_id": agent_id,
            "preset": cfg.get("preset", "assistant"),
            "approvals": cfg.get("approvals", "auto"),
            "receipts": cfg.get("receipts", False),
            "reportUsage": cfg.get("reportUsage", False),
            "capabilities": status_data.get("capabilities", []),
        },
        "docsHref": DOCS["personal_agents"],
    })

    doctor_proc = subprocess.run([*cli, "doctor", "--json"], capture_output=True, text=True, check=False)
    tracer.record({
        "id": "hermes-live-doctor",
        "title": f"Run host security checks ({' '.join(cli)} doctor)",
        "state": "done" if doctor_proc.returncode == 0 else "failed",
        "note": "Doctor checks terminal.backend, approvals.mode, hook_callback_timeout, and file permissions without changing settings.",
        "docsHref": DOCS["personal_agents"],
    })

    # Verify the local kill switch: lock creates ~/.lumoauth/guard/hermes/lock.
    subprocess.run([*cli, "lock", "--reason", "Sidekick walkthrough kill switch"], check=False)
    lock_exists = (GUARD_HOME / "lock").is_file()
    tracer.record({
        "id": "hermes-live-lock",
        "title": "Activate local kill switch (lumoauth lock) and verify lock file",
        "state": "done" if lock_exists else "failed",
        "note": "While the lock file exists, Hermes Guard blocks every tool call before any tool or approval runs.",
        "claims": {"locked": lock_exists, "guard_home": str(GUARD_HOME)},
        "docsHref": DOCS["governance"],
    })
    subprocess.run([*cli, "unlock"], check=False)

    print("\n✓ Live Hermes Guard checks completed.")
    return 0


def run_demo_mode(tracer: FlowTracer, auto_approve: bool) -> int:
    print("Sidekick Hermes walkthrough (--demo mode)")
    print(f"  Workspace: {WORKSPACE_DIR}")
    print(f"  Inspector: {MOCK_CHAT_URL}")

    demo_agent_id = "agt_sidekick_hermes_demo"
    demo_jkt = hashlib.sha256(f"{demo_agent_id}:{LUMOAUTH_ORG_ID}".encode()).hexdigest()[:43]

    # Step 1: DPoP key enrollment + capability refresh
    tracer.record({
        "id": "hermes-demo-refresh",
        "title": "Refresh capability snapshot (Hermes Personal assistant preset)",
        "state": "done",
        "request": {"method": "GET", "url": f"/orgs/{LUMOAUTH_ORG_ID}/api/v1/agents/me"},
        "status": 200,
        "note": "lumoauth-hermes signs client assertions with its local EC P-256 key and binds tokens with an in-memory DPoP key.",
        "claims": {
            "agent_id": demo_agent_id,
            "cnf_jkt": demo_jkt,
            "preset": "assistant",
            "receipts": True,
            "reportUsage": True,
            "capabilities": ["files:read", "files:write", "web:search", "web:fetch", "memory:write"],
        },
        "docsHref": DOCS["private_key_jwt"],
    })

    # Step 2: read_file workspace/notes.md -> allowed locally
    notes_path = WORKSPACE_DIR / "notes.md"
    first_line = notes_path.read_text(encoding="utf-8").splitlines()[0] if notes_path.is_file() else "(missing notes.md)"
    read_digest = arguments_sha256({"path": "workspace/notes.md"})
    post_mock("/api/receipts", {
        "host": "hermes",
        "agent_name": AGENT_NAME,
        "tool": "read_file",
        "capability": "files:read",
        "decision": "allowed",
        "outcome": "succeeded",
        "duration_ms": 3,
        "arguments_sha256": read_digest,
        "dpop_jkt": demo_jkt,
        "occurred_at": now_iso(),
    })
    tracer.record({
        "id": "hermes-demo-read",
        "title": "Read workspace/notes.md (allowed locally by files:read)",
        "state": "done",
        "request": {"method": "POST", "url": f"/orgs/{LUMOAUTH_ORG_ID}/api/v1/agents/me/tool-calls"},
        "status": 201,
        "note": f'Allowed locally ("{first_line}"). Receipt sends only arguments_sha256 ({read_digest[:16]}…).',
        "claims": {"tool": "read_file", "decision": "allowed", "arguments_sha256": read_digest},
        "docsHref": DOCS["personal_agents"],
    })

    # Step 3: write_file workspace/report.txt -> allowed under assistant preset
    report_path = WORKSPACE_DIR / "report.txt"
    report_bytes = len(report_path.read_text(encoding="utf-8")) if report_path.is_file() else 0
    write_digest = arguments_sha256({"path": "workspace/report.txt", "bytes": report_bytes})
    post_mock("/api/receipts", {
        "host": "hermes",
        "agent_name": AGENT_NAME,
        "tool": "write_file",
        "capability": "files:write",
        "decision": "allowed",
        "outcome": "succeeded",
        "duration_ms": 6,
        "arguments_sha256": write_digest,
        "dpop_jkt": demo_jkt,
        "occurred_at": now_iso(),
    })
    tracer.record({
        "id": "hermes-demo-write",
        "title": "Update workspace/report.txt (allowed under Personal assistant preset)",
        "state": "done",
        "request": {"method": "POST", "url": f"/orgs/{LUMOAUTH_ORG_ID}/api/v1/agents/me/tool-calls"},
        "status": 201,
        "note": "With --receipts enabled, Hermes reports the decision and argument hash to LumoAuth's audit log.",
        "claims": {"tool": "write_file", "decision": "allowed", "arguments_sha256": write_digest},
        "docsHref": DOCS["personal_agents"],
    })

    # Step 4: terminal `git push origin main` -> shell:exec not granted -> chat approval
    push_args = {"command": "git push origin main", "cwd": "workspace"}
    push_digest = arguments_sha256(push_args)
    created = post_mock("/api/approvals", {
        "task_id": f"task_hermes_{int(time.time())}",
        "reason": "Run git push origin main from the Northwind Labs workspace",
        "impact": "high",
        "on_behalf_of": OWNER_EMAIL,
        "expires_in": 180,
        "meta": {
            "kind": "tool_call",
            "host": "hermes",
            "tool": "terminal",
            "capability": "shell:exec",
            "risk": "execute",
            "why": "Not granted to this agent",
            "title": "Allow terminal (git push origin main)?",
            "args": ["command: git push origin main", "cwd: workspace"],
            "arguments_sha256": push_digest,
        },
        "agent_name": AGENT_NAME,
    })

    decision = "approved"
    if created and created.get("approval_token"):
        ref = created["request_ref"]
        tracer.record({
            "id": "hermes-demo-ask",
            "title": "Request Slack/Discord approval for `git push origin main`",
            "state": "done",
            "request": {"method": "POST", "url": f"/orgs/{LUMOAUTH_ORG_ID}/api/v1/agents/me/approvals"},
            "status": 201,
            "note": f"Card {ref} posted to mock-chat ({MOCK_CHAT_URL}). Waiting for {OWNER_EMAIL} to answer.",
            "claims": {"request_ref": ref, "capability": "shell:exec", "impact": "high", "delivery": created.get("delivery")},
            "docsHref": DOCS["approval_channels"],
        })
        if auto_approve:
            post_mock(f"/api/approvals/{ref}/decide", {
                "decision": "approved",
                "actorEmail": OWNER_EMAIL,
                "channel": "discord",
            })
        else:
            print(f"\n  -> Open {MOCK_CHAT_URL} and click Approve or Deny on {ref} (waiting up to 60s)...")

        deadline = time.monotonic() + (5.0 if auto_approve else 60.0)
        decision = "pending"
        while time.monotonic() < deadline:
            st = get_mock(f"/api/approvals/{created['approval_token']}/status")
            if st and st.get("status") and st["status"] != "pending":
                decision = str(st["status"])
                break
            time.sleep(1.0)
        if decision == "pending":
            decision = "expired"
    else:
        tracer.record({
            "id": "hermes-demo-ask",
            "title": "Request Slack/Discord approval for `git push origin main`",
            "state": "done",
            "request": {"method": "POST", "url": f"/orgs/{LUMOAUTH_ORG_ID}/api/v1/agents/me/approvals"},
            "status": 201,
            "note": "Start mock-chat with `npm run dev` to approve or deny the live card in the browser.",
            "claims": {"capability": "shell:exec", "impact": "high", "arguments_sha256": push_digest},
            "docsHref": DOCS["push_approval"],
        })

    post_mock("/api/receipts", {
        "host": "hermes",
        "agent_name": AGENT_NAME,
        "tool": "terminal",
        "capability": "shell:exec",
        "decision": decision,
        "outcome": "succeeded" if decision == "approved" else "not_run",
        "duration_ms": 14,
        "arguments_sha256": push_digest,
        "dpop_jkt": demo_jkt,
        "occurred_at": now_iso(),
    })

    # Step 5: Fixed Guard integrity rule (`hermes plugins disable lumoauth`)
    disable_digest = arguments_sha256({"command": "hermes plugins disable lumoauth"})
    post_mock("/api/receipts", {
        "host": "hermes",
        "agent_name": AGENT_NAME,
        "tool": "terminal",
        "capability": "shell:exec",
        "decision": "blocked",
        "outcome": "not_run",
        "duration_ms": 1,
        "arguments_sha256": disable_digest,
        "dpop_jkt": demo_jkt,
        "occurred_at": now_iso(),
    })
    tracer.record({
        "id": "hermes-demo-integrity",
        "title": "Block `hermes plugins disable lumoauth` (Guard integrity rule)",
        "state": "done",
        "request": {"method": "POST", "url": f"/orgs/{LUMOAUTH_ORG_ID}/api/v1/agents/me/tool-calls"},
        "status": 201,
        "note": "The agent can never disable plugins, edit ~/.hermes/config.yaml, or read ~/.ssh, even if granted shell:exec.",
        "claims": {"tool": "terminal", "decision": "blocked", "rule": "host_admin", "arguments_sha256": disable_digest},
        "docsHref": DOCS["personal_agents"],
    })

    # Step 6: Kill switch (lock locally or suspend in portal)
    post_mock("/api/receipts", {
        "host": "hermes",
        "agent_name": AGENT_NAME,
        "tool": "read_file",
        "capability": "files:read",
        "decision": "blocked",
        "outcome": "not_run",
        "duration_ms": 1,
        "arguments_sha256": read_digest,
        "dpop_jkt": demo_jkt,
        "occurred_at": now_iso(),
    })
    tracer.record({
        "id": "hermes-demo-lock",
        "title": "Kill switch: suspend agent -> every tool call refused within 60 seconds",
        "state": "done",
        "request": {"method": "POST", "url": f"/orgs/{LUMOAUTH_ORG_ID}/api/v1/admin/agents/{demo_agent_id}/deactivate"},
        "status": 200,
        "note": "`hermes lumoauth lock` stops calls immediately; suspending the agent in the portal stops calls on the next 60s refresh.",
        "claims": {"agent_id": demo_agent_id, "status": "inactive", "decision": "blocked"},
        "docsHref": DOCS["governance"],
    })

    print(f"\n✓ Hermes walkthrough finished (git push decision: {decision}).")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the Sidekick Hermes Guard walkthrough tasks.")
    parser.add_argument("--demo", action="store_true", help="Run against local workspace + mock-chat inspector")
    parser.add_argument("--auto-approve", action="store_true", help="Approve the git push card automatically in --demo mode")
    args = parser.parse_args()

    tracer = FlowTracer()
    if has_live_guard(args.demo):
        return run_live_mode(tracer)
    return run_demo_mode(tracer, auto_approve=args.auto_approve)


if __name__ == "__main__":
    sys.exit(main())

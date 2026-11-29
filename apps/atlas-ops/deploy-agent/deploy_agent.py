"""Atlas Ops Deploy Agent — Google ADK agent running on Kubernetes with zero static secrets.

Flows demonstrated:
1. Workload attestation: exchanges a Kubernetes projected ServiceAccount JWT (or SPIFFE
   JWT-SVID) for a 15-minute DPoP-bound LumoAuth agent access token.
2. Resource-scoped token exchange (RFC 8693 + RFC 8707 + RFC 9449): exchanges the attested
   token for a DPoP-bound token whose `aud` is the Go remediation service.
3. Autonomous staging rollback: calls POST /api/rollbacks for `checkout-staging` with a
   per-request DPoP proof; the Go service verifies DPoP and Zanzibar `deployer`.
4. Production rollback with human approval: initiates OpenID CIBA backchannel authorization
   (or zero-secret push + JIT approval) to the engineer on call's phone and passes the signed
   approval token in X-LumoAuth-Approval-Token.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import time
from pathlib import Path
from typing import Any, Dict, Optional

import requests
from fastapi import FastAPI, HTTPException
from google.adk.agents import Agent
from google.adk.runners import InMemoryRunner
from google.adk.tools import ToolContext
from google.genai import types
from lumoauth import DpopProofSigner, LumoAuth
from lumoauth.dpop import wants_new_nonce
from pydantic import BaseModel

from tracer import FlowTracer

LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
LUMOAUTH_ORG_ID = os.environ.get("LUMOAUTH_ORG_ID", "")
DEPLOY_AGENT_ID = os.environ.get("DEPLOY_AGENT_ID", "")
ONCALL_ENGINEER_EMAIL = os.environ.get(
    "ONCALL_ENGINEER_EMAIL", "marcus.okafor@northwind-labs.example.com"
)
REMEDIATION_SERVICE_URL = os.environ.get("REMEDIATION_SERVICE_URL", "http://localhost:8080").rstrip("/")
REMEDIATION_RESOURCE_URI = os.environ.get(
    "REMEDIATION_RESOURCE_URI", "https://remediation.northwind-labs.test/api/rollbacks"
)
WORKLOAD_TOKEN_FILE = os.environ.get("WORKLOAD_TOKEN_FILE", "/var/run/secrets/lumoauth/token")
CIBA_CLIENT_ID = os.environ.get("CIBA_CLIENT_ID", "")
CIBA_CLIENT_SECRET = os.environ.get("CIBA_CLIENT_SECRET", "")
GOOGLE_MODEL = os.environ.get("GOOGLE_MODEL", "gemini-2.5-flash")


class IncidentPayload(BaseModel):
    incident_id: str = "INC-0300"
    service: str = "checkout"
    suspect_revision: str = "v2.14.3"
    target_revision: str = "v2.14.2"
    root_cause: str = "Checkout 5xx regression after release v2.14.3"
    triaged_by: Optional[str] = None
    include_production: bool = True


class WorkloadSession:
    """Holds the in-memory DPoP key and short-lived attested tokens for one incident run."""

    def __init__(self, tracer: FlowTracer) -> None:
        if not LUMOAUTH_ORG_ID or not DEPLOY_AGENT_ID:
            raise RuntimeError(
                "Set LUMOAUTH_ORG_ID and DEPLOY_AGENT_ID (run `npm run seed` at the repository root)."
            )
        self.tracer = tracer
        self.api_base = f"{LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/api/v1"
        self.dpop = DpopProofSigner()
        self.client = LumoAuth(base_url=LUMOAUTH_URL, org_id=LUMOAUTH_ORG_ID)
        self.attested_token: str = ""
        self.remediation_token: str = ""

    def read_platform_token(self) -> str:
        """Read the projected Kubernetes service account JWT or SPIFFE JWT-SVID."""
        token_path = Path(WORKLOAD_TOKEN_FILE)
        if not token_path.is_file():
            raise RuntimeError(
                f"Projected workload token not found at {token_path}. "
                "Mount a projected serviceAccountToken volume in Kubernetes or set WORKLOAD_TOKEN_FILE."
            )
        return token_path.read_text(encoding="utf-8").strip()

    def authenticate_workload(self) -> None:
        """Exchange the pod's platform JWT for a 15-minute DPoP-bound LumoAuth token."""
        attested = self.client.agents.attest(
            DEPLOY_AGENT_ID,
            self.read_platform_token,
            dpop=self.dpop,
        )
        self.attested_token = attested.access_token
        self.tracer.record(
            title="Exchange Kubernetes service account token for a DPoP-bound LumoAuth token",
            method="POST",
            url=f"{self.api_base}/agents/{DEPLOY_AGENT_ID}/attest",
            status=200,
            note=(
                f"Attested workload {attested.identity.get('subject', 'k8s')} with no stored secret. "
                f"Issued {attested.token_type} token valid for {attested.expires_in or 900}s "
                f"(cnf.jkt={self.dpop.thumbprint})."
            ),
            token=self.attested_token,
            docs_href="https://docs.lumoauth.dev/agents/workload-federation",
        )

        # Exchange the org-API token via RFC 8693 + RFC 8707 for a DPoP-bound token scoped
        # specifically to the Go remediation service (`aud` = REMEDIATION_RESOURCE_URI).
        token_url = f"{self.api_base}/oauth/token"
        form_data = {
            "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
            "subject_token": self.attested_token,
            "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
            "resource": REMEDIATION_RESOURCE_URI,
            "scope": "deployments:rollback",
        }
        resp = self._post_with_dpop_retry(token_url, data=form_data, use_access_token=False)
        body = resp.json()
        if not resp.ok or "access_token" not in body:
            raise RuntimeError(f"Resource token exchange failed ({resp.status_code}): {body}")
        self.remediation_token = body["access_token"]
        self.tracer.record(
            title="Exchange attested token for a remediation-service DPoP token (RFC 8693 + RFC 8707)",
            method="POST",
            url=token_url,
            status=resp.status_code,
            note=(
                f"Bound token audience to {REMEDIATION_RESOURCE_URI} with key thumbprint "
                f"{self.dpop.thumbprint}."
            ),
            token=self.remediation_token,
            docs_href="https://docs.lumoauth.dev/oauth/resource-indicators",
        )

    def _post_with_dpop_retry(
        self,
        url: str,
        *,
        data: Optional[Dict[str, Any]] = None,
        json_body: Optional[Dict[str, Any]] = None,
        extra_headers: Optional[Dict[str, str]] = None,
        access_token: Optional[str] = None,
        use_access_token: bool = True,
    ) -> requests.Response:
        tok = access_token if access_token is not None else (self.attested_token if use_access_token else None)
        for attempt in range(2):
            headers = self.dpop.headers("POST", url, access_token=tok)
            headers["Accept"] = "application/json"
            if extra_headers:
                headers.update(extra_headers)
            resp = requests.post(url, headers=headers, data=data, json=json_body, timeout=30)
            self.dpop.observe_response(url, resp.headers)
            parsed = resp.json() if resp.content else {}
            if attempt == 0 and wants_new_nonce(resp.status_code, resp.headers, parsed):
                continue
            return resp
        return resp  # pragma: no cover

    def execute_rollback(
        self,
        *,
        incident_id: str,
        service: str,
        target_revision: str,
        reason: str,
        approval_token: Optional[str] = None,
    ) -> Dict[str, Any]:
        rollback_url = f"{REMEDIATION_SERVICE_URL}/api/rollbacks"
        extra = {"X-LumoAuth-Approval-Token": approval_token} if approval_token else None
        resp = self._post_with_dpop_retry(
            rollback_url,
            json_body={
                "incident_id": incident_id,
                "service": service,
                "target_revision": target_revision,
                "reason": reason,
            },
            extra_headers=extra,
            access_token=self.remediation_token,
        )
        body = resp.json() if resp.content else {}
        self.tracer.record(
            title=f"Call Go remediation service to roll back {service}",
            method="POST",
            url=rollback_url,
            status=resp.status_code,
            note=(
                f"Sent DPoP-bound token"
                + (" plus signed production approval JWT." if approval_token else " (autonomous staging rollback).")
                + f" Response: {body.get('rollback', {}).get('id', body.get('error', resp.status_code))}"
            ),
            docs_href="https://docs.lumoauth.dev/oauth/security",
        )
        if not resp.ok:
            return {"ok": False, "status": resp.status_code, "error": body}
        return {"ok": True, "status": resp.status_code, "result": body}

    def request_production_approval(self, incident_id: str, target_revision: str) -> Dict[str, Any]:
        """Request approval on the on-call engineer's phone before rolling back checkout-prod.

        Uses agent-initiated OpenID CIBA when CIBA_CLIENT_ID/CIBA_CLIENT_SECRET are configured,
        or zero-secret push + JIT approval using the pod's DPoP-bound attested token.
        """
        detail = {
            "type": "deployments",
            "actions": ["rollback"],
            "identifier": "checkout-prod",
        }
        binding_message = f"{incident_id}: Roll back checkout-prod to {target_revision}"

        if CIBA_CLIENT_ID and CIBA_CLIENT_SECRET:
            return self._request_approval_via_ciba(binding_message, detail)
        return self._request_approval_via_push_and_jit(incident_id, binding_message, detail)

    def _request_approval_via_ciba(
        self, binding_message: str, detail: Dict[str, Any]
    ) -> Dict[str, Any]:
        bc_url = f"{self.api_base}/oauth/bc-authorize"
        resp = self._post_with_dpop_retry(
            bc_url,
            data={
                "client_id": CIBA_CLIENT_ID,
                "client_secret": CIBA_CLIENT_SECRET,
                "agent_id": DEPLOY_AGENT_ID,
                "login_hint": ONCALL_ENGINEER_EMAIL,
                "binding_message": binding_message,
                "authorization_details": json.dumps(detail),
                "requested_ttl": "300",
            },
            access_token=self.attested_token,
        )
        bc_body = resp.json() if resp.content else {}
        self.tracer.record(
            title="Send CIBA backchannel authorization request to engineer on call",
            method="POST",
            url=bc_url,
            status=resp.status_code,
            note=f"Sent phone approval prompt to {ONCALL_ENGINEER_EMAIL}: {binding_message}",
            docs_href="https://docs.lumoauth.dev/agents/async-authorization",
        )
        if not resp.ok or "auth_req_id" not in bc_body:
            return {"status": "error", "error": bc_body}

        auth_req_id = bc_body["auth_req_id"]
        interval = int(bc_body.get("interval", 5))
        deadline = time.monotonic() + min(int(bc_body.get("expires_in", 300)), 300)
        token_url = f"{self.api_base}/oauth/token"

        while time.monotonic() < deadline:
            time.sleep(interval)
            poll = requests.post(
                token_url,
                data={
                    "grant_type": "urn:openid:params:grant-type:ciba",
                    "auth_req_id": auth_req_id,
                    "client_id": CIBA_CLIENT_ID,
                    "client_secret": CIBA_CLIENT_SECRET,
                },
                timeout=30,
            )
            poll_body = poll.json() if poll.content else {}
            error_code = poll_body.get("error")
            if error_code == "slow_down":
                interval += 5
                continue
            if error_code == "authorization_pending":
                continue
            if error_code:
                self.tracer.record(
                    title="Production CIBA approval did not succeed",
                    method="POST",
                    url=token_url,
                    status=poll.status_code,
                    note=f"CIBA decision: {error_code}",
                    docs_href="https://docs.lumoauth.dev/agents/async-authorization",
                )
                return {"status": error_code, "error": poll_body}

            approval_token = poll_body["access_token"]
            self.tracer.record(
                title="Receive signed approval token after engineer approves on phone",
                method="POST",
                url=token_url,
                status=poll.status_code,
                note="Engineer approved the exact production rollback action.",
                token=approval_token,
                docs_href="https://docs.lumoauth.dev/agents/async-authorization",
            )
            return {"status": "approved", "approval_token": approval_token}

        return {"status": "expired_token"}

    def _request_approval_via_push_and_jit(
        self, incident_id: str, binding_message: str, detail: Dict[str, Any]
    ) -> Dict[str, Any]:
        # 1. Send a push approval prompt directly to the engineer's LumoAuth mobile app.
        push_url = f"{self.api_base}/agents/me/approvals"
        push_resp = self._post_with_dpop_retry(
            push_url,
            json_body={
                "task_id": f"rollback-{incident_id}",
                "reason": binding_message,
                "impact": "high",
                "on_behalf_of": ONCALL_ENGINEER_EMAIL,
                "expires_in": 300,
                "meta": {
                    "kind": "tool_call",
                    "tool": "rollback_production",
                    "title": binding_message,
                    "why": "Automated staging rollback succeeded; production requires engineer approval.",
                },
            },
            access_token=self.attested_token,
        )
        push_body = push_resp.json() if push_resp.content else {}
        self.tracer.record(
            title="Send push approval prompt to the engineer on call's phone",
            method="POST",
            url=push_url,
            status=push_resp.status_code,
            note=f"Delivery channels: {push_body.get('delivery', [push_body.get('status', 'unknown')])}",
            docs_href="https://docs.lumoauth.dev/agents/push-approval",
        )
        if not push_resp.ok or "approval_token" not in push_body:
            return {"status": "not_delivered", "error": push_body}

        # 2. Poll the push approval until approved, denied, or expired.
        approval_id = push_body["approval_token"]
        status_url = f"{self.api_base}/agents/me/approvals/{approval_id}/status"
        deadline = time.monotonic() + 180
        push_decision = "pending"
        while time.monotonic() < deadline:
            time.sleep(3)
            hdrs = self.dpop.headers("GET", status_url, access_token=self.attested_token)
            st = requests.get(status_url, headers=hdrs, timeout=30)
            st_body = st.json() if st.content else {}
            push_decision = str(st_body.get("status", "pending"))
            if push_decision != "pending":
                break
        if push_decision != "approved":
            return {"status": push_decision}

        # 3. Mint a short-lived signed JIT approval token scoped to checkout-prod.
        task_url = f"{self.api_base}/jit/tasks"
        task_resp = self._post_with_dpop_retry(
            task_url,
            json_body={"name": binding_message, "task_type": "production-rollback"},
            access_token=self.attested_token,
        )
        task_id = (task_resp.json() or {}).get("task_id")
        req_url = f"{self.api_base}/jit/request"
        jit_resp = self._post_with_dpop_retry(
            req_url,
            json_body={
                "task_id": task_id,
                "authorization_details": [detail],
                "justification": binding_message,
            },
            access_token=self.attested_token,
        )
        jit_body = jit_resp.json() if jit_resp.content else {}
        request_id = jit_body.get("request_id")
        if not request_id:
            return {"status": "jit_error", "error": jit_body}

        token_url = f"{self.api_base}/jit/request/{request_id}/token"
        tok_resp = self._post_with_dpop_retry(token_url, json_body={}, access_token=self.attested_token)
        tok_body = tok_resp.json() if tok_resp.content else {}
        if not tok_resp.ok or "access_token" not in tok_body:
            return {"status": jit_body.get("status", "pending"), "error": tok_body}

        approval_jwt = tok_body["access_token"]
        self.tracer.record(
            title="Issue scoped JIT approval token for production rollback",
            method="POST",
            url=token_url,
            status=tok_resp.status_code,
            note="Minted short-lived approval JWT bound to deployments:rollback on checkout-prod.",
            token=approval_jwt,
            docs_href="https://docs.lumoauth.dev/agents/jit",
        )
        return {"status": "approved", "approval_token": approval_jwt}


def build_adk_agent(session: WorkloadSession, incident: IncidentPayload) -> Agent:
    """Create the Google ADK deploy agent with a before_tool_callback approval guard."""

    def rollback_staging(target_revision: str) -> dict:
        """Roll back the checkout-staging deployment autonomously."""
        return session.execute_rollback(
            incident_id=incident.incident_id,
            service="checkout-staging",
            target_revision=target_revision,
            reason=incident.root_cause,
        )

    def rollback_production(target_revision: str, tool_context: ToolContext) -> dict:
        """Roll back checkout-prod after the engineer on call approves on their phone."""
        approval_token = tool_context.state.get("production_approval_token")
        return session.execute_rollback(
            incident_id=incident.incident_id,
            service="checkout-prod",
            target_revision=target_revision,
            reason=incident.root_cause,
            approval_token=approval_token,
        )

    def guard_before_tool(tool: Any, args: dict, tool_context: ToolContext) -> Optional[dict]:
        """Require phone approval before any production rollback tool executes."""
        if tool.name != "rollback_production":
            return None
        target_rev = str(args.get("target_revision") or incident.target_revision)
        decision = session.request_production_approval(incident.incident_id, target_rev)
        if decision.get("status") != "approved":
            return {
                "ok": False,
                "error": f"Production rollback refused: approval status was {decision.get('status')}",
            }
        tool_context.state["production_approval_token"] = decision["approval_token"]
        return None

    return Agent(
        name="atlas_deploy_agent",
        model=GOOGLE_MODEL,
        instruction=(
            "You are the Atlas Ops deploy agent for Northwind Labs. "
            "Always roll back checkout-staging first. Only roll back checkout-prod after "
            "staging succeeds and the on-call engineer approves."
        ),
        tools=[rollback_staging, rollback_production],
        before_tool_callback=guard_before_tool,
    )


async def handle_incident(incident: IncidentPayload) -> Dict[str, Any]:
    tracer = FlowTracer()
    session = WorkloadSession(tracer)
    session.authenticate_workload()

    if os.environ.get("GOOGLE_API_KEY"):
        adk_agent = build_adk_agent(session, incident)
        runner = InMemoryRunner(agent=adk_agent, app_name="atlas-ops-deploy")
        adk_session = await runner.session_service.create_session(
            app_name="atlas-ops-deploy", user_id="atlas-triage"
        )
        prompt = (
            f"Incident {incident.incident_id}: {incident.root_cause}. "
            f"Roll back checkout-staging to {incident.target_revision}"
            + (
                f", then roll back checkout-prod to {incident.target_revision}."
                if incident.include_production
                else "."
            )
        )
        request = types.Content(role="user", parts=[types.Part(text=prompt)])
        final_text = ""
        async for event in runner.run_async(
            user_id="atlas-triage", session_id=adk_session.id, new_message=request
        ):
            if event.is_final_response() and event.content and event.content.parts:
                final_text = event.content.parts[0].text or ""
        return {"mode": "google-adk-llm", "summary": final_text, "trace": tracer.to_dicts()}

    # Deterministic fallback when GOOGLE_API_KEY is unset: runs the exact same
    # staging rollback -> CIBA/push approval -> production rollback sequence.
    staging = session.execute_rollback(
        incident_id=incident.incident_id,
        service="checkout-staging",
        target_revision=incident.target_revision,
        reason=incident.root_cause,
    )
    production: Optional[Dict[str, Any]] = None
    if staging.get("ok") and incident.include_production:
        decision = session.request_production_approval(incident.incident_id, incident.target_revision)
        if decision.get("status") == "approved":
            production = session.execute_rollback(
                incident_id=incident.incident_id,
                service="checkout-prod",
                target_revision=incident.target_revision,
                reason=incident.root_cause,
                approval_token=decision["approval_token"],
            )
        else:
            production = {"ok": False, "approval": decision}

    return {
        "mode": "google-adk-deterministic",
        "staging": staging,
        "production": production,
        "trace": tracer.to_dicts(),
    }


app = FastAPI(title="Atlas Ops Deploy Agent")


@app.get("/healthz")
def healthz() -> Dict[str, Any]:
    missing = [k for k in ("LUMOAUTH_ORG_ID", "DEPLOY_AGENT_ID") if not os.environ.get(k)]
    return {
        "status": "ok",
        "service": "atlas-ops-deploy-agent",
        "agent_id": DEPLOY_AGENT_ID,
        "missing_env": missing,
    }


@app.post("/incidents")
async def receive_incident(incident: IncidentPayload) -> Dict[str, Any]:
    try:
        return await handle_incident(incident)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def main() -> None:
    parser = argparse.ArgumentParser(description="Atlas Ops Deploy Agent (Google ADK + LumoAuth)")
    parser.add_argument("--incident", default="INC-0300", help="Incident ID to remediate")
    parser.add_argument("--target-revision", default="v2.14.2", help="Revision to roll back to")
    parser.add_argument("--staging-only", action="store_true", help="Skip production rollback")
    parser.add_argument("--serve", action="store_true", help="Run the FastAPI HTTP server")
    args = parser.parse_args()

    if args.serve:
        import uvicorn

        uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8081")))
        return

    payload = IncidentPayload(
        incident_id=args.incident,
        target_revision=args.target_revision,
        include_production=not args.staging_only,
    )
    result = asyncio.run(handle_incident(payload))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()

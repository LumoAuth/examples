"""Atlas Deploy Agent: a Google ADK agent on Kubernetes that stores no secret.

1. The pod's service account token is the proof of identity. The agent exchanges
   it for a LumoAuth access token that is valid for 15 minutes and bound to a key
   that exists only in memory (DPoP).
2. It exchanges that token for one whose audience is the remediation service.
3. It rolls back `checkout-staging` by itself.
4. For `checkout-prod` it asks the engineer on call. After the person approves,
   LumoAuth issues an approval token for exactly this rollback.

`POST /incidents` starts the work. Only the triage agent may call it.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, Optional

import requests
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
from lumoauth import DpopProofSigner, LumoAuth, LumoAuthApiError, LumoAuthAuthenticationError
from lumoauth.dpop import wants_new_nonce
from lumoauth.fastapi import AccessTokenClaims, require_access_token
from pydantic import BaseModel, Field

from tracer import FlowTracer

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
logger = logging.getLogger("atlas.deploy")


def setting(name: str, default: str = "") -> str:
    return os.environ.get(name, "").strip() or default


LUMOAUTH_URL = setting("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
LUMOAUTH_ORG_ID = setting("LUMOAUTH_ORG_ID")
DEPLOY_AGENT_ID = setting("DEPLOY_AGENT_ID")
TRIAGE_AGENT_ID = setting("TRIAGE_AGENT_ID")
ONCALL_ENGINEER_EMAIL = setting("ONCALL_ENGINEER_EMAIL", "marcus.okafor@northwind-labs.example.com")
WORKLOAD_TOKEN_FILE = setting("WORKLOAD_TOKEN_FILE", "/var/run/secrets/lumoauth/token")
REMEDIATION_SERVICE_URL = setting("REMEDIATION_SERVICE_URL", "http://localhost:8080").rstrip("/")
REMEDIATION_RESOURCE_URI = setting("REMEDIATION_RESOURCE_URI", "https://remediation.northwind-labs.example.com")
# The audience of tokens for this agent's own API, and its public address when a
# proxy with HTTPS stands in front of it.
DEPLOY_AGENT_RESOURCE_URI = setting("DEPLOY_AGENT_RESOURCE_URI", "https://deploy-agent.northwind-labs.example.com")
DEPLOY_AGENT_PUBLIC_URL = setting("DEPLOY_AGENT_PUBLIC_URL").rstrip("/")
GOOGLE_API_KEY = setting("GOOGLE_API_KEY")
GOOGLE_MODEL = setting("GOOGLE_MODEL", "gemini-3.8-flash")
# Any server with the OpenAI API works here, a local one too.
OPENAI_API_KEY = setting("OPENAI_API_KEY")
OPENAI_BASE_URL = setting("OPENAI_BASE_URL", "https://api.openai.com/v1")
OPENAI_MODEL = setting("OPENAI_MODEL")

API_BASE = f"{LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/api/v1"


class Incident(BaseModel):
    incident_id: str = Field(pattern=r"^[A-Za-z0-9-]{1,40}$")
    target_revision: str = Field(pattern=r"^v[0-9.]{1,20}$")
    root_cause: str = Field(default="", max_length=300)
    include_production: bool = True


class WorkloadSession:
    """The DPoP key and the tokens of this pod. All of them stay in memory.

    LumoAuth accepts each platform token once. Kubernetes writes a new one before
    the old one expires, so the session keeps its LumoAuth tokens between two
    incidents and reads the file again only when they are about to expire.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._reset()

    def _reset(self) -> None:
        self.dpop = DpopProofSigner()
        self._agent_token = ""
        self._service_token = ""
        self._expires_at = 0.0

    def forget(self) -> None:
        with self._lock:
            self._reset()

    def authenticate(self, tracer: FlowTracer) -> None:
        with self._lock:
            if self._service_token and time.monotonic() < self._expires_at - 60:
                return
            self._reset()
            self._attest(tracer)
            self._exchange(tracer)

    def _attest(self, tracer: FlowTracer) -> None:
        client = LumoAuth(base_url=LUMOAUTH_URL, org_id=LUMOAUTH_ORG_ID)
        try:
            attested = client.agents.attest(DEPLOY_AGENT_ID, read_platform_token, dpop=self.dpop)
        except LumoAuthAuthenticationError as exc:
            raise RuntimeError(
                "LumoAuth refused the platform token. It was used before, it has expired, it is for "
                "another agent, or the agent is suspended. The audit log of the organization has the reason."
            ) from exc
        self._agent_token = attested.access_token
        self._expires_at = time.monotonic() + (attested.expires_in or 900)
        tracer.record(
            title="Exchange the service account token for a LumoAuth token",
            method="POST",
            url=f"{API_BASE}/agents/{DEPLOY_AGENT_ID}/attest",
            status=200,
            note=f"LumoAuth verified the workload {attested.identity.get('subject')}. No secret was sent.",
            token=self._agent_token,
            docs_href="https://docs.lumoauth.dev/agents/workload-federation",
        )

    def _exchange(self, tracer: FlowTracer) -> None:
        url = f"{API_BASE}/oauth/token"
        answer = self.call(
            "POST",
            url,
            data={
                "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
                "subject_token": self._agent_token,
                "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
                "resource": REMEDIATION_RESOURCE_URI,
                "scope": "deployments:rollback",
            },
        )
        body = json_of(answer)
        if not answer.ok:
            raise RuntimeError(f"The token exchange failed: HTTP {answer.status_code} {body.get('error')}")
        self._service_token = body["access_token"]
        tracer.record(
            title="Exchange it for a token for the remediation service",
            method="POST",
            url=url,
            status=answer.status_code,
            note="The new token has one audience and one scope.",
            token=self._service_token,
            docs_href="https://docs.lumoauth.dev/oauth/resource-indicators",
        )

    def lumoauth(self, method: str, path: str, **kwargs: Any) -> requests.Response:
        """Call the LumoAuth API as this agent."""
        return self.call(method, API_BASE + path, token=self._agent_token, **kwargs)

    def remediation(self, path: str, **kwargs: Any) -> requests.Response:
        """Call the remediation service as this agent."""
        return self.call("POST", REMEDIATION_SERVICE_URL + path, token=self._service_token, **kwargs)

    def call(
        self, method: str, url: str, *, token: Optional[str] = None, headers: Optional[Dict[str, str]] = None, **kwargs: Any
    ) -> requests.Response:
        """Send a request with a new DPoP proof. Repeat it once when the server asks for a nonce."""
        for attempt in (1, 2):
            proof = self.dpop.headers(method, url, access_token=token)
            answer = requests.request(
                method, url, headers={"Accept": "application/json", **(headers or {}), **proof}, timeout=30, **kwargs
            )
            self.dpop.observe_response(url, answer.headers)
            if attempt == 2 or not wants_new_nonce(answer.status_code, answer.headers, json_of(answer)):
                break
        return answer


def read_platform_token() -> str:
    """Read the service account token that Kubernetes keeps in the pod."""
    path = Path(WORKLOAD_TOKEN_FILE)
    if not path.is_file():
        raise RuntimeError(f"There is no service account token at {path}. Run `npm run tokens`, or mount the projected volume.")
    return path.read_text(encoding="utf-8").strip()


def json_of(answer: requests.Response) -> Dict[str, Any]:
    try:
        body = answer.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


session = WorkloadSession()


def roll_back(tracer: FlowTracer, incident: Incident, service: str, approval_token: Optional[str] = None) -> Dict[str, Any]:
    """Ask the remediation service for one rollback."""
    answer = session.remediation(
        "/api/rollbacks",
        json={"incident_id": incident.incident_id, "service": service, "target_revision": incident.target_revision},
        headers={"X-LumoAuth-Approval-Token": approval_token} if approval_token else None,
    )
    body = json_of(answer)
    rollback = body.get("rollback") or {}
    tracer.record(
        title=f"Roll back {service}",
        method="POST",
        url=f"{REMEDIATION_SERVICE_URL}/api/rollbacks",
        status=answer.status_code,
        note=(
            f"Rolled back to {rollback.get('to_revision')} ({rollback.get('id')})."
            if answer.ok
            else f"Refused with {body.get('error')}: {body.get('error_description')}"
        ),
        docs_href="https://docs.lumoauth.dev/oauth/security",
    )
    if answer.status_code == 401:
        # The token was revoked. Start again with a new platform token.
        session.forget()
    return {"ok": answer.ok, "status": answer.status_code, "error": body.get("error"), "rollback": rollback or None}


def roll_back_staging(tracer: FlowTracer, incident: Incident) -> Dict[str, Any]:
    staging = roll_back(tracer, incident, "checkout-staging")
    if staging["error"] != "token_revoked":
        return staging
    # An agent that was resumed gets new tokens. A suspended one gets none.
    try:
        session.authenticate(tracer)
    except RuntimeError as exc:
        return {**staging, "detail": str(exc)}
    return roll_back(tracer, incident, "checkout-staging")


def ask_engineer(tracer: FlowTracer, incident: Incident, service: str) -> Dict[str, Any]:
    """Ask the engineer on call to approve one rollback, and wait for the answer."""
    reason = f"{incident.incident_id}: roll back {service} to {incident.target_revision}"
    # A task that acts for a named person: every request in it needs the consent of that person.
    task = session.lumoauth("POST", "/jit/task", json={"name": reason, "type": "production-rollback", "on_behalf_of": ONCALL_ENGINEER_EMAIL})
    if not task.ok:
        return {"status": "error", "error": json_of(task).get("error_description")}
    task_id = json_of(task)["task_id"]

    created = session.lumoauth(
        "POST",
        "/jit/request",
        json={
            "task_id": task_id,
            "authorization_details": {"type": "deployments", "actions": ["rollback"], "identifier": service},
            "justification": reason,
            "requested_ttl": 300,
        },
    )
    body = json_of(created)
    tracer.record(
        title="Ask the engineer on call to approve",
        method="POST",
        url=f"{API_BASE}/jit/request",
        status=created.status_code,
        note=(
            f"Waiting for {ONCALL_ENGINEER_EMAIL}. The request is in the LumoAuth app, in an email, "
            f"and at {LUMOAUTH_URL}/account/my-agents."
        ),
        docs_href="https://docs.lumoauth.dev/agents/jit",
    )
    if not created.ok:
        return {"status": "error", "error": body.get("error_description") or body.get("error"), "task_id": task_id}

    request_id, status = body["request_id"], body["status"]
    deadline = time.monotonic() + 330
    while status == "pending" and time.monotonic() < deadline:
        time.sleep(3)
        polled = session.lumoauth("GET", f"/jit/request/{request_id}/status")
        if polled.status_code == 401:
            return {"status": "revoked", "task_id": task_id}
        if polled.ok:
            status = json_of(polled).get("status", status)
    if status != "approved":
        tracer.record(
            title="No approval",
            note=f"The request is {status}. Production stays as it is.",
            docs_href="https://docs.lumoauth.dev/agents/jit",
        )
        return {"status": status, "task_id": task_id}

    issued = session.lumoauth("POST", f"/jit/request/{request_id}/token")
    token = json_of(issued).get("access_token")
    if not issued.ok or not token:
        return {"status": "error", "error": json_of(issued).get("error_description"), "task_id": task_id}
    tracer.record(
        title="Receive the approval token",
        method="POST",
        url=f"{API_BASE}/jit/request/{request_id}/token",
        status=issued.status_code,
        note="It names the person, the agent and the one rollback that was approved.",
        token=token,
        docs_href="https://docs.lumoauth.dev/agents/jit",
    )
    return {"status": "approved", "approval_token": token, "task_id": task_id}


def roll_back_production(tracer: FlowTracer, incident: Incident) -> Dict[str, Any]:
    decision = ask_engineer(tracer, incident, "checkout-prod")
    try:
        if decision["status"] != "approved":
            return {"ok": False, "approval": decision["status"], "error": decision.get("error")}
        return roll_back(tracer, incident, "checkout-prod", decision["approval_token"])
    finally:
        # The end of the task revokes its approval tokens.
        if decision.get("task_id"):
            session.lumoauth("POST", f"/jit/task/{decision['task_id']}/complete")


def configured_model() -> Any:
    """The model that picks the tools, or None for the fixed order."""
    if GOOGLE_API_KEY:
        return GOOGLE_MODEL
    if OPENAI_API_KEY and OPENAI_MODEL:
        from google.adk.models.lite_llm import LiteLlm

        # The Responses API: current OpenAI models call tools through it.
        return LiteLlm(model=f"openai/responses/{OPENAI_MODEL}", api_base=OPENAI_BASE_URL, api_key=OPENAI_API_KEY, timeout=600)
    return None


def build_adk_agent(tracer: FlowTracer, incident: Incident, model: Any, results: Dict[str, Any]) -> Any:
    """The same two steps as tools of a Google ADK agent.

    The approval is inside the production tool, so no choice of the model skips it.
    The remediation service checks the approval token in any case.
    """
    from google.adk.agents import Agent

    def rollback_staging() -> dict:
        """Roll back the checkout-staging deployment to the previous revision."""
        results["staging"] = roll_back_staging(tracer, incident)
        return results["staging"]

    def rollback_production() -> dict:
        """Ask the engineer on call for approval, then roll back checkout-prod."""
        if not incident.include_production:
            return {"ok": False, "error": "this incident does not include production"}
        if not (results.get("staging") or {}).get("ok"):
            return {"ok": False, "error": "roll back checkout-staging first"}
        if results.get("production"):
            return results["production"]  # one question to the engineer for each incident
        results["production"] = roll_back_production(tracer, incident)
        return results["production"]

    return Agent(
        name="atlas_deploy_agent",
        model=model,
        instruction=(
            "You are the deploy agent of Northwind Labs. Roll back checkout-staging first. "
            "Roll back checkout-prod only after staging succeeded, and only when the incident asks for it. "
            "Report what happened in two sentences."
        ),
        tools=[rollback_staging, rollback_production],
    )


async def run_adk_agent(agent: Any, incident: Incident) -> str:
    from google.adk.runners import InMemoryRunner
    from google.genai import types

    runner = InMemoryRunner(agent=agent, app_name="atlas-ops")
    chat = await runner.session_service.create_session(app_name="atlas-ops", user_id="atlas")
    prompt = (
        f"Incident {incident.incident_id}: {incident.root_cause} Roll back to {incident.target_revision}. "
        f"Production: {'yes' if incident.include_production else 'no'}."
    )
    text = ""
    async for event in runner.run_async(
        user_id="atlas", session_id=chat.id, new_message=types.Content(role="user", parts=[types.Part(text=prompt)])
    ):
        if event.is_final_response() and event.content and event.content.parts:
            text = event.content.parts[0].text or ""
    return text


def handle_incident(incident: Incident) -> Dict[str, Any]:
    """Run one incident. A configured model picks the tools, without one the order is fixed."""
    tracer = FlowTracer()
    session.authenticate(tracer)
    model = configured_model()
    if model is not None:
        results: Dict[str, Any] = {"staging": None, "production": None}
        summary = asyncio.run(run_adk_agent(build_adk_agent(tracer, incident, model, results), incident))
        return {"mode": "google-adk", **results, "summary": summary}
    staging = roll_back_staging(tracer, incident)
    production = None
    if staging["ok"] and incident.include_production:
        production = roll_back_production(tracer, incident)
    return {"mode": "fixed-order", "staging": staging, "production": production}


# ── HTTP API ─────────────────────────────────────────────────────────

app = FastAPI(title="Atlas Deploy Agent")
runs: Dict[str, Dict[str, Any]] = {}
runs_lock = threading.Lock()


def public_url(request: Request) -> str:
    """The address that the caller signed in its DPoP proof."""
    if DEPLOY_AGENT_PUBLIC_URL and request.url.netloc == DEPLOY_AGENT_PUBLIC_URL.split("://", 1)[-1]:
        return DEPLOY_AGENT_PUBLIC_URL + request.url.path
    return str(request.url)


triage_token = require_access_token(
    issuer=API_BASE,
    resource=DEPLOY_AGENT_RESOURCE_URI,
    scopes=["incidents:triage"],
    require_dpop=True,
    request_url=public_url,
)


def from_triage_agent(claims: AccessTokenClaims = Depends(triage_token)) -> AccessTokenClaims:
    """Accept the triage agent and nobody else."""
    if not TRIAGE_AGENT_ID or claims.agent_id != TRIAGE_AGENT_ID or claims.is_delegated:
        raise HTTPException(403, {"error": "access_denied", "error_description": "Only the triage agent may report an incident."})
    return claims


def run_in_background(incident: Incident) -> None:
    try:
        result = {"status": "finished", **handle_incident(incident)}
    except Exception as exc:  # the run must end, also after an error of the model
        logger.exception("incident %s failed", incident.incident_id)
        result = {"status": "failed", "error": f"{type(exc).__name__}: {exc}"}
    logger.info("incident %s: %s", incident.incident_id, json.dumps(result))
    with runs_lock:
        runs[incident.incident_id] = result


@app.get("/healthz")
def healthz() -> Dict[str, str]:
    return {"status": "ok", "service": "atlas-deploy-agent"}


@app.post("/incidents", status_code=202)
def receive_incident(
    incident: Incident, background: BackgroundTasks, _: AccessTokenClaims = Depends(from_triage_agent)
) -> Dict[str, str]:
    # An approval can take minutes, so the caller gets its answer now.
    with runs_lock:
        if any(run["status"] == "running" for run in runs.values()):
            raise HTTPException(409, {"error": "busy", "error_description": "Another incident is in progress."})
        runs[incident.incident_id] = {"status": "running"}
    background.add_task(run_in_background, incident)
    return {"incident_id": incident.incident_id, "status": "running"}


@app.get("/incidents/{incident_id}")
def incident_status(incident_id: str, _: AccessTokenClaims = Depends(from_triage_agent)) -> Dict[str, Any]:
    with runs_lock:
        if incident_id not in runs:
            raise HTTPException(404, {"error": "not_found"})
        return {"incident_id": incident_id, **runs[incident_id]}


def main() -> None:
    parser = argparse.ArgumentParser(description="Atlas Deploy Agent")
    parser.add_argument("--serve", action="store_true", help="serve POST /incidents")
    parser.add_argument("--incident", default="INC-manual", help="run one incident now")
    parser.add_argument("--target-revision", default="v2.14.2")
    parser.add_argument("--staging-only", action="store_true")
    args = parser.parse_args()

    missing = [name for name in ("LUMOAUTH_ORG_ID", "DEPLOY_AGENT_ID", "TRIAGE_AGENT_ID") if not setting(name)]
    if missing:
        raise SystemExit(f"Set {', '.join(missing)} in .env. `npm run seed` prints the values.")

    if args.serve:
        import uvicorn

        uvicorn.run(app, host="0.0.0.0", port=int(setting("PORT", "8081")), log_level="warning")
        return
    incident = Incident(incident_id=args.incident, target_revision=args.target_revision, include_production=not args.staging_only)
    try:
        result = handle_incident(incident)
    except (RuntimeError, LumoAuthApiError) as exc:
        raise SystemExit(f"The deploy agent stopped: {exc}") from exc
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()

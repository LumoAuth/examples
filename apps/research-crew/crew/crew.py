"""Research Crew — CrewAI multi-agent team with LumoAuth delegation, Ask API,
A2A agent cards, OpenTelemetry trace correlation, and per-agent budgets.

Run modes:
    python crew.py --serve                      # HTTP API for the React Chain Viewer
    python crew.py --topic "Nordic batteries"   # Run one full market research workflow
    python crew.py --test-writer-read           # Demonstrate Writer capability denial
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from typing import Any

import requests
import uvicorn
from crewai import Agent, Crew, Process, Task
from crewai.tools import tool
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from lumoauth import (
    DelegationChain,
    LumoAuthAgent,
    LumoAuthApiError,
    LumoAuthPermissionDeniedError,
    LumoAuthRateLimitError,
)
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.requests import RequestsInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from pydantic import BaseModel

from cards import FlowTracer, token_summary, verify_specialist_cards

# Load root .env automatically when running locally without Docker Compose.
load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=False)


def configure_tracing() -> trace.Tracer:
    """Set up OpenTelemetry so every LumoAuth and Go service call shares one trace ID."""
    provider = TracerProvider(resource=Resource.create({"service.name": "northwind-research-crew"}))
    otlp_endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "").strip()
    if otlp_endpoint:
        provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=otlp_endpoint)))
    trace.set_tracer_provider(provider)
    RequestsInstrumentor().instrument()
    return trace.get_tracer("northwind.research-crew")


TRACER = configure_tracing()

AGENT_DEFS = [
    {
        "key": "coordinator",
        "name": "Research Coordinator",
        "env_prefix": "COORDINATOR",
        "capabilities": ["documents:read", "warehouse:query", "reports:write"],
    },
    {
        "key": "searcher",
        "name": "Document Searcher",
        "env_prefix": "SEARCHER",
        "capabilities": ["documents:read"],
    },
    {
        "key": "warehouse-reader",
        "name": "Warehouse Reader",
        "env_prefix": "WAREHOUSE_READER",
        "capabilities": ["warehouse:query"],
    },
    {
        "key": "writer",
        "name": "Report Writer",
        "env_prefix": "WRITER",
        "capabilities": ["reports:write"],
    },
]


def missing_env_vars() -> list[str]:
    required = [
        "LUMOAUTH_ORG_ID",
        "COORDINATOR_CLIENT_ID",
        "COORDINATOR_CLIENT_SECRET",
        "SEARCHER_CLIENT_ID",
        "SEARCHER_CLIENT_SECRET",
        "WAREHOUSE_READER_CLIENT_ID",
        "WAREHOUSE_READER_CLIENT_SECRET",
        "WRITER_CLIENT_ID",
        "WRITER_CLIENT_SECRET",
    ]
    return [name for name in required if not os.environ.get(name, "").strip()]


def document_service_url() -> str:
    return os.environ.get("DOCUMENT_SERVICE_URL", "http://localhost:8080").rstrip("/")


def document_service_audience() -> str:
    return os.environ.get(
        "DOCUMENT_SERVICE_AUDIENCE", "https://documents.northwind.example.com"
    ).strip()


def build_agents() -> dict[str, LumoAuthAgent]:
    """Instantiate all four agents from environment credentials and authenticate each."""
    missing = missing_env_vars()
    if missing:
        raise RuntimeError(f"Missing required environment variables: {', '.join(missing)}")

    agents: dict[str, LumoAuthAgent] = {}
    for spec in AGENT_DEFS:
        prefix = spec["env_prefix"]
        agent = LumoAuthAgent(
            client_id=os.environ[f"{prefix}_CLIENT_ID"],
            client_secret=os.environ[f"{prefix}_CLIENT_SECRET"],
        )
        if not agent.authenticate():
            raise RuntimeError(
                f"Agent '{spec['name']}' could not authenticate. Check {prefix}_CLIENT_ID and {prefix}_CLIENT_SECRET."
            )
        agents[spec["key"]] = agent
    return agents


def current_trace_headers() -> tuple[str, str]:
    """Return `(trace_id, w3c_traceparent)` for the active OpenTelemetry span."""
    ctx = trace.get_current_span().get_span_context()
    if not ctx or not ctx.is_valid:
        return "", ""
    trace_id = f"{ctx.trace_id:032x}"
    span_id = f"{ctx.span_id:016x}"
    return trace_id, f"00-{trace_id}-{span_id}-01"


def report_model_usage(
    agent: LumoAuthAgent,
    agent_name: str,
    tokens: int,
    cost_usd: float,
    tracer: FlowTracer,
) -> dict[str, Any]:
    """Report model token consumption to LumoAuth so per-agent budgets stay current."""
    try:
        result = agent.report_usage(tokens=tokens, cost_usd=cost_usd)
        budget = result.get("budget") or agent.get_budget_status()
        tracer.record(
            f"budget-{agent.client_id}",
            f"Report model usage for {agent_name}",
            state="done",
            method="POST",
            url=f"/orgs/{agent.org_id}/api/v1/agents/me/usage",
            status=200,
            note=(
                f"Reported {tokens} tokens (${cost_usd:.4f}). "
                f"Today: {budget.get('tokens_used_today', tokens)} / "
                f"{budget.get('max_tokens_per_day', 'unlimited')} tokens."
            ),
            docs_path="agents/governance",
        )
        return budget
    except LumoAuthRateLimitError as exc:
        tracer.record(
            f"budget-{agent.client_id}",
            f"Budget exhausted for {agent_name}",
            state="failed",
            method="POST",
            url=f"/orgs/{agent.org_id}/api/v1/agents/me/usage",
            status=429,
            error=f"budget_exceeded: {exc}",
            docs_path="agents/governance",
        )
        return {"exhausted": True, "error": "budget_exceeded"}
    except LumoAuthApiError as exc:
        return {"error": str(exc)}


def push_telemetry(event: dict[str, Any] | None = None, agents: list[dict[str, Any]] | None = None) -> None:
    """Send card checks, Ask API denials, and budget snapshots to the Document Service event feed."""
    payload: dict[str, Any] = {}
    if event:
        payload["event"] = event
    if agents:
        payload["agents"] = agents
    if not payload:
        return
    try:
        requests.post(f"{document_service_url()}/api/chain-events", json=payload, timeout=5)
    except requests.RequestException:
        # Telemetry to the local chain viewer is best-effort when running crew.py standalone.
        pass


def collect_agent_snapshots(
    agents: dict[str, LumoAuthAgent],
    card_results: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    card_by_key = {c["key"]: c for c in (card_results or [])}
    snapshots: list[dict[str, Any]] = []
    for spec in AGENT_DEFS:
        key = spec["key"]
        agent = agents[key]
        try:
            budget = agent.get_budget_status()
        except Exception:
            budget = {}
        card = card_by_key.get(key, {})
        snapshots.append(
            {
                "key": key,
                "id": agent.client_id,
                "name": spec["name"],
                "capabilities": spec["capabilities"],
                "cardStatus": card.get("cardStatus", "coordinator" if key == "coordinator" else ""),
                "cardSigner": card.get("cardSigner", ""),
                "budget": budget,
            }
        )
    return snapshots


def run_research_workflow(
    topic: str,
    user_access_token: str | None = None,
    include_writer_denial: bool = False,
) -> dict[str, Any]:
    """Execute one full market research run under a single OpenTelemetry trace ID."""
    user_token = (user_access_token or os.environ.get("USER_ACCESS_TOKEN", "")).strip()
    if not user_token:
        raise ValueError(
            "USER_ACCESS_TOKEN is required. Run `npm run signin` or sign in from the web UI."
        )

    tracer = FlowTracer()
    agents = build_agents()
    coordinator = agents["coordinator"]
    searcher = agents["searcher"]
    warehouse_reader = agents["warehouse-reader"]
    writer = agents["writer"]
    audience = document_service_audience()
    doc_url = document_service_url()

    with TRACER.start_as_current_span("research-crew.generate-report") as span:
        span.set_attribute("northwind.topic", topic)
        trace_id, traceparent = current_trace_headers()

        # 1. Verify specialist A2A agent cards before delegating work.
        card_results = verify_specialist_cards(
            coordinator,
            [
                {"key": "searcher", "id": searcher.client_id, "name": "Document Searcher"},
                {
                    "key": "warehouse-reader",
                    "id": warehouse_reader.client_id,
                    "name": "Warehouse Reader",
                },
                {"key": "writer", "id": writer.client_id, "name": "Report Writer"},
            ],
            tracer,
        )

        # 2. Analyst -> Coordinator RFC 8693 token exchange.
        chain = DelegationChain(coordinator)
        chain.set_user_token("analyst", user_token)
        coord_token = chain.exchange(
            "analyst",
            ["documents:read", "warehouse:query", "reports:write"],
            resource=audience,
        )
        analyst_sub = DelegationChain.get_subject(coord_token) or "analyst"
        tracer.record(
            "exchange-coordinator",
            "Analyst delegates broad research scopes to Coordinator",
            state="done",
            method="POST",
            url=f"/orgs/{coordinator.org_id}/api/v1/oauth/token",
            status=200,
            note=(
                f"Issued delegated token for subject {analyst_sub} with actor "
                f"{coordinator.client_id} and audience {audience}."
            ),
            token=coord_token,
            token_title="Coordinator delegated token (depth 1)",
            docs_path="agents/delegation",
        )

        # 3. Coordinator -> Specialists narrowed sub-agent exchanges (act depth 2).
        searcher_token = chain.delegate_to_sub_agent(
            "analyst",
            searcher.access_token or "",
            ["documents:read"],
            resource=audience,
        )
        tracer.record(
            "delegate-searcher",
            "Coordinator narrows token to documents:read for Searcher",
            state="done",
            method="POST",
            url=f"/orgs/{coordinator.org_id}/api/v1/oauth/token",
            status=200,
            note=(
                f"Actor chain grew to {DelegationChain.parse_actor_chain(searcher_token)}. "
                "Dropped warehouse:query and reports:write."
            ),
            token=searcher_token,
            token_title="Searcher delegated token (depth 2, documents:read)",
            docs_path="agents/delegation",
        )

        reader_token = chain.delegate_to_sub_agent(
            "analyst",
            warehouse_reader.access_token or "",
            ["warehouse:query"],
            resource=audience,
        )
        tracer.record(
            "delegate-warehouse-reader",
            "Coordinator narrows token to warehouse:query for Warehouse Reader",
            state="done",
            method="POST",
            url=f"/orgs/{coordinator.org_id}/api/v1/oauth/token",
            status=200,
            note=(
                f"Actor chain grew to {DelegationChain.parse_actor_chain(reader_token)}. "
                "Dropped documents:read and reports:write."
            ),
            token=reader_token,
            token_title="Warehouse Reader delegated token (depth 2, warehouse:query)",
            docs_path="agents/delegation",
        )

        writer_token = chain.delegate_to_sub_agent(
            "analyst",
            writer.access_token or "",
            ["reports:write"],
            resource=audience,
        )
        tracer.record(
            "delegate-writer",
            "Coordinator narrows token to reports:write for Writer",
            state="done",
            method="POST",
            url=f"/orgs/{coordinator.org_id}/api/v1/oauth/token",
            status=200,
            note=(
                f"Actor chain grew to {DelegationChain.parse_actor_chain(writer_token)}. "
                "Writer receives no read scopes."
            ),
            token=writer_token,
            token_title="Writer delegated token (depth 2, reports:write)",
            docs_path="agents/delegation",
        )

        # Shared state collected by the CrewAI tools during execution.
        artifacts: dict[str, Any] = {"documents": [], "metrics": [], "report": None}

        @tool("Search internal documents")
        def search_internal_documents(query: str) -> str:
            """Search Northwind Labs internal market research briefs using Searcher's narrowed token."""
            verdict = searcher.ask("documents:read", {"query": query}, traceparent=traceparent)
            if not verdict.get("allowed"):
                return f"Refused by LumoAuth Ask API: {verdict.get('reason')}"
            resp = requests.get(
                f"{doc_url}/api/documents",
                params={"q": query},
                headers={"Authorization": f"Bearer {searcher_token}"},
                timeout=15,
            )
            tracer.record(
                "call-documents",
                "Searcher reads internal documents from Go Document Service",
                state="done" if resp.ok else "failed",
                method="GET",
                url=f"{doc_url}/api/documents?q={query}",
                status=resp.status_code,
                note="Document service verified the 2-actor chain and minted a 3-hop Transaction Token."
                if resp.ok
                else None,
                error=None if resp.ok else resp.text,
                docs_path="agents/delegation",
            )
            resp.raise_for_status()
            payload = resp.json()
            artifacts["documents"] = (payload.get("data") or {}).get("documents", [])
            report_model_usage(searcher, "Document Searcher", 1450, 0.0072, tracer)
            return json.dumps(artifacts["documents"])

        @tool("Query warehouse metrics")
        def query_warehouse_metrics(region: str) -> str:
            """Query Northwind Labs shipment and revenue metrics using Warehouse Reader's narrowed token."""
            verdict = warehouse_reader.ask("warehouse:query", {"region": region}, traceparent=traceparent)
            if not verdict.get("allowed"):
                return f"Refused by LumoAuth Ask API: {verdict.get('reason')}"
            resp = requests.get(
                f"{doc_url}/api/warehouse",
                params={"region": region},
                headers={"Authorization": f"Bearer {reader_token}"},
                timeout=15,
            )
            tracer.record(
                "call-warehouse",
                "Warehouse Reader queries metrics from Go Document Service",
                state="done" if resp.ok else "failed",
                method="GET",
                url=f"{doc_url}/api/warehouse?region={region}",
                status=resp.status_code,
                note="Document service verified scope warehouse:query and propagated a short-lived Transaction Token."
                if resp.ok
                else None,
                error=None if resp.ok else resp.text,
                docs_path="agents/delegation",
            )
            resp.raise_for_status()
            payload = resp.json()
            artifacts["metrics"] = (payload.get("data") or {}).get("metrics", [])
            report_model_usage(warehouse_reader, "Warehouse Reader", 980, 0.0049, tracer)
            return json.dumps(artifacts["metrics"])

        @tool("Publish market report")
        def publish_market_report(title: str, summary: str) -> str:
            """Publish the finished market report using Writer's reports:write delegated token."""
            verdict = writer.ask("reports:write", {"title": title}, traceparent=traceparent)
            if not verdict.get("allowed"):
                return f"Refused by LumoAuth Ask API: {verdict.get('reason')}"
            findings = [
                f"{doc['id']}: {doc['title']} — {doc['excerpt']}"
                for doc in artifacts["documents"][:3]
            ]
            for row in artifacts["metrics"][:2]:
                findings.append(
                    f"{row['quarter']} ({row['region']}): {row['shipmentsMw']} MW shipped, "
                    f"${row['revenueMusd']}M revenue (+{row['yoyGrowthPct']}% YoY)."
                )
            resp = requests.post(
                f"{doc_url}/api/reports",
                headers={"Authorization": f"Bearer {writer_token}"},
                json={"topic": topic, "title": title, "summary": summary, "findings": findings},
                timeout=15,
            )
            tracer.record(
                "call-reports",
                "Writer saves finished report to Go Document Service",
                state="done" if resp.ok else "failed",
                method="POST",
                url=f"{doc_url}/api/reports",
                status=resp.status_code,
                note="Writer saved the report under Analyst -> Coordinator -> Writer without ever holding read access."
                if resp.ok
                else None,
                error=None if resp.ok else resp.text,
                docs_path="agents/registry-crewai",
            )
            resp.raise_for_status()
            artifacts["report"] = resp.json().get("report")
            report_model_usage(writer, "Report Writer", 1820, 0.0091, tracer)
            return json.dumps(artifacts["report"])

        # 4. Run CrewAI with an LLM when OPENAI_API_KEY is present; otherwise run
        #    the exact same tool sequence deterministically so the app works without an LLM key.
        use_llm = bool(os.environ.get("OPENAI_API_KEY", "").strip())
        if use_llm:
            llm_model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")
            searcher_agent = Agent(
                role="Document Searcher",
                goal="Find internal Northwind Labs market research briefs.",
                backstory="You hold documents:read and pass verified findings to the coordinator.",
                tools=[search_internal_documents],
                llm=llm_model,
            )
            reader_agent = Agent(
                role="Warehouse Reader",
                goal="Read quarterly regional shipment and revenue metrics.",
                backstory="You hold warehouse:query and summarize numerical trends.",
                tools=[query_warehouse_metrics],
                llm=llm_model,
            )
            writer_agent = Agent(
                role="Report Writer",
                goal="Compile verified findings into a concise market report.",
                backstory="You hold reports:write only and never read source documents directly.",
                tools=[publish_market_report],
                llm=llm_model,
            )
            crew = Crew(
                agents=[searcher_agent, reader_agent, writer_agent],
                tasks=[
                    Task(
                        description=f"Search internal documents for: {topic}",
                        expected_output="Matching Northwind Labs briefs.",
                        agent=searcher_agent,
                    ),
                    Task(
                        description=f"Query warehouse metrics for {topic} in Nordics.",
                        expected_output="Quarterly shipment and revenue metrics.",
                        agent=reader_agent,
                    ),
                    Task(
                        description=(
                            f"Publish a market report titled 'Northwind Labs Market Report: {topic}' "
                            "summarizing the briefs and metrics from earlier tasks."
                        ),
                        expected_output="Confirmation with the saved report ID.",
                        agent=writer_agent,
                    ),
                ],
                process=Process.sequential,
            )
            crew.kickoff()
            mode = "crewai-llm"
        else:
            search_internal_documents.run(topic)
            query_warehouse_metrics.run("Nordics")
            publish_market_report.run(
                title=f"Northwind Labs Market Report: {topic}",
                summary=(
                    f"Prepared for analyst {analyst_sub}. Nordic cell supply rose 28.4% YoY in Q4 "
                    "to 748 MW ($118.6M revenue) with faster Baltic port throughput and strong LFP demand."
                ),
            )
            mode = "crewai-deterministic"

        report_model_usage(coordinator, "Research Coordinator", 1100, 0.0055, tracer)
        snapshots = collect_agent_snapshots(agents, card_results)
        push_telemetry(agents=snapshots)

        writer_denial = None
        if include_writer_denial:
            writer_denial = run_writer_denial_test(
                document_id="DOC-2026-041",
                user_access_token=user_token,
            )

        return {
            "traceId": trace_id,
            "traceparent": traceparent,
            "mode": mode,
            "subject": analyst_sub,
            "report": artifacts["report"],
            "documentsCount": len(artifacts["documents"]),
            "metricsCount": len(artifacts["metrics"]),
            "cards": card_results,
            "agents": snapshots,
            "steps": tracer.steps,
            "writerDenial": writer_denial,
        }


def run_writer_denial_test(
    document_id: str = "DOC-2026-041",
    user_access_token: str | None = None,
) -> dict[str, Any]:
    """Ask the Report Writer (reports:write only) to read a document and verify every layer refuses."""
    user_token = (user_access_token or os.environ.get("USER_ACCESS_TOKEN", "")).strip()
    if not user_token:
        raise ValueError(
            "USER_ACCESS_TOKEN is required. Run `npm run signin` or sign in from the web UI."
        )

    tracer = FlowTracer()
    agents = build_agents()
    coordinator = agents["coordinator"]
    writer = agents["writer"]
    audience = document_service_audience()
    doc_url = document_service_url()

    with TRACER.start_as_current_span("research-crew.writer-denial-check") as span:
        span.set_attribute("northwind.document_id", document_id)
        trace_id, traceparent = current_trace_headers()

        # Layer 1: LumoAuth Ask API preflight check denies documents:read for Writer.
        ask_result = writer.ask(
            "documents:read",
            {"document_id": document_id, "requested_by": "analyst-walkthrough"},
            traceparent=traceparent,
        )
        tracer.record(
            "writer-ask-deny",
            f"Ask API checks whether Writer may read {document_id}",
            state="failed" if not ask_result.get("allowed") else "done",
            method="POST",
            url=f"/orgs/{writer.org_id}/api/v1/agents/ask",
            status=200,
            error=None
            if ask_result.get("allowed")
            else f"Denied ({ask_result.get('decided_by', 'capabilities')}): {ask_result.get('reason')}",
            note=f"Audit ID: {ask_result.get('audit_id', 'recorded')} | Trace ID: {trace_id}",
            docs_path="agents/ask-api",
        )

        # Record the Ask API denial on the Document Service timeline so the UI shows it immediately.
        chain = DelegationChain(coordinator)
        chain.set_user_token("analyst", user_token)
        coord_token = chain.exchange(
            "analyst",
            ["documents:read", "warehouse:query", "reports:write"],
            resource=audience,
        )
        analyst_sub = DelegationChain.get_subject(coord_token) or "analyst"

        push_telemetry(
            event={
                "kind": "capability_denial",
                "method": "POST",
                "path": f"/orgs/{writer.org_id}/api/v1/agents/ask (documents:read)",
                "status": 403,
                "allowed": False,
                "reason": ask_result.get("reason", "Writer does not hold documents:read"),
                "auditId": ask_result.get("audit_id", ""),
                "traceId": trace_id,
                "traceparent": traceparent,
                "subject": analyst_sub,
                "subjectLabel": f"Analyst ({analyst_sub})",
                "actors": [
                    {
                        "id": coordinator.client_id,
                        "label": "Research Coordinator",
                        "role": "coordinator",
                        "scopes": ["documents:read", "warehouse:query", "reports:write"],
                        "note": "Delegated report writing task.",
                    },
                    {
                        "id": writer.client_id,
                        "label": "Report Writer",
                        "role": "writer",
                        "scopes": ["reports:write"],
                        "note": "Asked LumoAuth for documents:read and was refused.",
                    },
                ],
                "rawActorChain": [writer.client_id, coordinator.client_id],
                "scopes": ["reports:write"],
                "requiredScope": "documents:read",
                "steps": tracer.steps,
            }
        )

        # Layer 2: Narrowed token exchange refuses documents:read for Writer.
        delegation_refusal: dict[str, Any] = {"refused": False}
        try:
            chain.delegate_to_sub_agent(
                "analyst",
                writer.access_token or "",
                ["documents:read"],
                resource=audience,
            )
        except (LumoAuthPermissionDeniedError, LumoAuthApiError) as exc:
            delegation_refusal = {
                "refused": True,
                "code": getattr(exc, "code", "access_denied"),
                "message": str(exc),
            }
            tracer.record(
                "writer-exchange-deny",
                "LumoAuth refuses narrowed token exchange for documents:read to Writer",
                state="failed",
                method="POST",
                url=f"/orgs/{coordinator.org_id}/api/v1/oauth/token",
                status=getattr(exc, "status_code", 403) or 403,
                error=f"{delegation_refusal['code']}: {delegation_refusal['message']}",
                docs_path="agents/delegation",
            )

        # Layer 3: Even if Writer sends its legitimate reports:write delegated token
        #          to GET /api/documents, the Go Document Service refuses with 403.
        writer_write_token = chain.delegate_to_sub_agent(
            "analyst",
            writer.access_token or "",
            ["reports:write"],
            resource=audience,
        )
        doc_resp = requests.get(
            f"{doc_url}/api/documents",
            params={"q": document_id},
            headers={"Authorization": f"Bearer {writer_write_token}"},
            timeout=15,
        )
        tracer.record(
            "writer-service-deny",
            "Go Document Service refuses Writer's reports:write token on GET /api/documents",
            state="failed" if doc_resp.status_code == 403 else "done",
            method="GET",
            url=f"{doc_url}/api/documents?q={document_id}",
            status=doc_resp.status_code,
            error=doc_resp.text if doc_resp.status_code >= 400 else None,
            token=writer_write_token,
            token_title="Writer delegated token (reports:write only)",
            docs_path="agents/delegation",
        )

        return {
            "traceId": trace_id,
            "documentId": document_id,
            "askResult": ask_result,
            "delegationRefusal": delegation_refusal,
            "documentServiceStatus": doc_resp.status_code,
            "documentServiceBody": doc_resp.json() if doc_resp.headers.get("content-type", "").startswith("application/json") else doc_resp.text,
            "writerTokenSummary": token_summary("Writer delegated token", writer_write_token),
            "steps": tracer.steps,
        }


# ---------------------------------------------------------------------------
# FastAPI HTTP wrapper so the React Chain Viewer can trigger crew runs live
# ---------------------------------------------------------------------------

app = FastAPI(title="Northwind Labs Research Crew API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class RunResearchRequest(BaseModel):
    topic: str = "Q4 Nordic Battery Supply Chain"
    userAccessToken: str | None = None
    includeWriterDenial: bool = False


class WriterReadRequest(BaseModel):
    documentId: str = "DOC-2026-041"
    userAccessToken: str | None = None


@app.get("/health")
def health() -> dict[str, Any]:
    missing = missing_env_vars()
    return {
        "status": "ok",
        "service": "northwind-research-crew",
        "missingEnv": missing,
        "hasUserToken": bool(os.environ.get("USER_ACCESS_TOKEN", "").strip()),
        "llmMode": "crewai-llm" if os.environ.get("OPENAI_API_KEY", "").strip() else "crewai-deterministic",
        "documentServiceUrl": document_service_url(),
        "documentServiceAudience": document_service_audience(),
    }


@app.post("/api/run-research")
def api_run_research(req: RunResearchRequest) -> dict[str, Any]:
    try:
        return run_research_workflow(
            topic=req.topic,
            user_access_token=req.userAccessToken,
            include_writer_denial=req.includeWriterDenial,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/test-writer-read")
def api_test_writer_read(req: WriterReadRequest) -> dict[str, Any]:
    try:
        return run_writer_denial_test(
            document_id=req.documentId,
            user_access_token=req.userAccessToken,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def main() -> None:
    parser = argparse.ArgumentParser(description="Northwind Labs Research Crew")
    parser.add_argument("--serve", action="store_true", help="Start the FastAPI crew HTTP server.")
    parser.add_argument(
        "--topic",
        default="Q4 Nordic Battery Supply Chain",
        help="Market research topic for a single CLI crew run.",
    )
    parser.add_argument(
        "--test-writer-read",
        action="store_true",
        help="Run only the Writer capability denial check.",
    )
    args = parser.parse_args()

    if args.serve:
        port = int(os.environ.get("CREW_API_PORT", "8090"))
        uvicorn.run(app, host="0.0.0.0", port=port)
        return

    try:
        if args.test_writer_read:
            result = run_writer_denial_test()
        else:
            result = run_research_workflow(topic=args.topic, include_writer_denial=True)
        print(json.dumps({"traceId": result.get("traceId"), "summary": "completed"}, indent=2))
    finally:
        provider = trace.get_tracer_provider()
        if hasattr(provider, "shutdown"):
            provider.shutdown()


if __name__ == "__main__":
    main()

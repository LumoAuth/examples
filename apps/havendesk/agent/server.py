"""HTTP runner exposing Haven's LangGraph workflows to the Next.js dashboard.

Only the dashboard's server calls it, with the access token of the person who is
signed in. Keep it on a private address: compose.yaml does not publish its port.

Run locally:
    PORT=8003 python server.py
"""

from __future__ import annotations

import os
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastmcp.exceptions import ToolError
from lumoauth import LumoAuthApiError
from pydantic import BaseModel, Field

from haven_agent import HavenRuntime

app = FastAPI(title="Havendesk Haven Agent Runner", version="1.0.0")
runtime = HavenRuntime()


class PersonRequest(BaseModel):
    """Haven reads tickets and replies for a person, so the token is required."""

    user_access_token: str = Field(min_length=1)
    session_id: str = Field(min_length=1)


class TriageRequest(PersonRequest):
    ticket_id: str


class ReplyRequest(PersonRequest):
    ticket_id: str
    body: str


class RefundRequest(BaseModel):
    """Haven refunds under its own name, so it does not need the person's token."""

    session_id: str = Field(min_length=1)
    ticket_id: str
    invoice_id: str
    amount_usd: float = Field(gt=0)
    reason: str
    requested_by: str


class ResumeRequest(BaseModel):
    request_id: str


class OwnerRequest(BaseModel):
    request_id: str
    session_id: str = Field(min_length=1)


class SyncRequest(BaseModel):
    session_id: str = Field(min_length=1)


@app.exception_handler(RuntimeError)
@app.exception_handler(ToolError)
@app.exception_handler(LumoAuthApiError)
def refused(_: Request, exc: Exception) -> JSONResponse:
    """LumoAuth or an MCP server refused a step. Tell the dashboard which one."""
    return JSONResponse({"detail": str(exc)}, status_code=502)


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {"ok": True, "service": "haven-agent"}


@app.post("/runs/triage")
def run_triage(payload: TriageRequest) -> dict[str, Any]:
    return runtime.run_triage(
        payload.ticket_id,
        user_access_token=payload.user_access_token,
        session_id=payload.session_id,
    )


@app.post("/runs/reply")
def run_reply(payload: ReplyRequest) -> dict[str, Any]:
    return runtime.post_reply(
        payload.ticket_id,
        payload.body,
        user_access_token=payload.user_access_token,
        session_id=payload.session_id,
    )


@app.post("/runs/refund")
def run_refund(payload: RefundRequest) -> dict[str, Any]:
    return runtime.start_refund(
        payload.ticket_id,
        payload.invoice_id,
        payload.amount_usd,
        payload.reason,
        requested_by=payload.requested_by,
        session_id=payload.session_id,
    )


@app.post("/runs/refund/owner")
def run_owner(payload: OwnerRequest) -> dict[str, Any]:
    """Did this person ask for the refund that waits?"""
    return {"is_owner": runtime.is_owner(payload.request_id, payload.session_id)}


@app.post("/runs/refund/resume")
def run_resume(payload: ResumeRequest) -> dict[str, Any]:
    """Look at LumoAuth's decision and continue the refund that waits for it."""
    outcome = runtime.resume_refund(payload.request_id)
    return {"resumed": outcome is not None, "status": outcome["status"] if outcome else None}


@app.post("/runs/refunds/sync")
def run_sync(payload: SyncRequest) -> dict[str, Any]:
    return runtime.sync_refunds(payload.session_id)


if __name__ == "__main__":
    uvicorn.run(
        app,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8003")),
    )

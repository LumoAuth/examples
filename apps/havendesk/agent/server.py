"""HTTP runner exposing Haven's LangGraph workflows to the Next.js dashboard.

Run locally:
    PORT=8003 python server.py
"""

from __future__ import annotations

import os
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException
from lumoauth import LumoAuthApiError
from pydantic import BaseModel, Field

from haven_agent import HavenRuntime

app = FastAPI(title="Havendesk Haven Agent Runner", version="1.0.0")
runtime = HavenRuntime()


class TriageRequest(BaseModel):
    ticket_id: str
    user_access_token: str | None = None
    session_id: str = "rep-session"


class ReplyRequest(BaseModel):
    ticket_id: str
    body: str
    user_access_token: str | None = None
    session_id: str = "rep-session"


class RefundRequest(BaseModel):
    ticket_id: str
    invoice_id: str
    amount_usd: float = Field(gt=0)
    reason: str
    rep_email: str = ""
    user_access_token: str | None = None
    session_id: str = "rep-session"
    use_push: bool = False


class ResumeRefundRequest(BaseModel):
    thread_id: str
    request_id: str
    decision_status: str


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "haven-agent",
        "aauth_key_loaded": runtime.aauth is not None,
    }


@app.post("/runs/triage")
def run_triage(payload: TriageRequest) -> dict[str, Any]:
    try:
        return runtime.run_triage(
            payload.ticket_id,
            user_access_token=payload.user_access_token,
            session_id=payload.session_id,
        )
    except (RuntimeError, ValueError, LumoAuthApiError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/runs/reply")
def run_reply(payload: ReplyRequest) -> dict[str, Any]:
    try:
        return runtime.post_reply(
            payload.ticket_id,
            payload.body,
            user_access_token=payload.user_access_token,
            session_id=payload.session_id,
        )
    except (RuntimeError, ValueError, LumoAuthApiError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/runs/refund")
def run_refund(payload: RefundRequest) -> dict[str, Any]:
    try:
        return runtime.start_refund(
            payload.ticket_id,
            payload.invoice_id,
            payload.amount_usd,
            payload.reason,
            rep_email=payload.rep_email,
            user_access_token=payload.user_access_token,
            session_id=payload.session_id,
            use_push=payload.use_push,
        )
    except (RuntimeError, ValueError, LumoAuthApiError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/runs/refund/resume")
def run_resume(payload: ResumeRefundRequest) -> dict[str, Any]:
    try:
        return runtime.resume_refund(
            payload.thread_id,
            request_id=payload.request_id,
            decision_status=payload.decision_status,
        )
    except (RuntimeError, ValueError, LumoAuthApiError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


if __name__ == "__main__":
    uvicorn.run(
        app,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8003")),
    )

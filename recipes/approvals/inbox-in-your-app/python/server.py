"""The server side of an approvals inbox in your own app. An approver signs
in, and the server lists and decides the requests of agents with the token
of that person.

    python approvals/inbox-in-your-app/python/server.py
"""
import os
import secrets
from pathlib import Path

import requests
import uvicorn
from fastapi import Body, Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from lumoauth import LumoAuth, LumoAuthApiError
from lumoauth.fastapi import get_current_user, lumo_auth_router, require_auth
from starlette.middleware.sessions import SessionMiddleware

base_url = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev")
org_id = os.environ["LUMOAUTH_ORG_ID"]
port = int(os.environ.get("PORT", "3000"))

app = FastAPI()
# Use a fixed secret outside a test. A browser does not send the lax cookie
# with a form that another site posts. So no other site can approve a request
# in the name of the approver.
app.add_middleware(
    SessionMiddleware,
    secret_key=os.environ.get("SESSION_SECRET") or secrets.token_hex(32),
    same_site="lax",
)

# Adds /auth/login, /auth/callback and /auth/logout. The scope jit:approve
# makes the token of the approver valid for the calls below.
app.include_router(
    lumo_auth_router(
        base_url=base_url,
        organization=org_id,
        client_id=os.environ["LUMOAUTH_CLIENT_ID"],
        scope="openid profile email jit:approve",
    ),
    prefix="/auth",
)

approver = require_auth(scopes=["jit:approve"])


def approver_token(request: Request) -> str:
    """The token of the signed-in approver. The router keeps it in the session."""
    return request.session["__lumoauth"]["tokens"]["access_token"]


@app.get("/")
def page(request: Request):
    if get_current_user(request) is None:
        return RedirectResponse("/auth/login")
    return FileResponse(Path(__file__).parent.parent / "inbox.html")


@app.get("/api/approvals", dependencies=[Depends(approver)])
def approvals(request: Request):
    """The queue: the requests that this person may decide."""
    lumo = LumoAuth(base_url=base_url, org_id=org_id, token_provider=lambda: approver_token(request))
    try:
        return lumo.jit.pending()
    except LumoAuthApiError as error:
        # A person without jit.approve gets 403, unless a request waits for their own consent.
        return JSONResponse(error.body or {"error": error.code}, status_code=error.status_code or 500)


@app.post("/api/approvals/{request_id}/{decision}", dependencies=[Depends(approver)])
def decide(request: Request, request_id: str, decision: str, body: dict = Body(default={})):
    """A decision. The SDK has no call for it, so this is plain HTTP."""
    if decision not in ("approve", "deny"):
        raise HTTPException(status_code=404)
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        raise HTTPException(status_code=415)
    note = body.get("note") or None
    answer = requests.post(
        f"{base_url}/orgs/{org_id}/api/v1/jit/{decision}/{request_id}",
        headers={"Authorization": f"Bearer {approver_token(request)}"},
        # Notes and reasons stay inside the organization. The agent does not see them.
        json={"notes": note} if decision == "approve" else {"reason": note},
        timeout=30,
    )
    result = answer.json()
    print(f"{request_id}: {result.get('status') or result.get('error')}", flush=True)
    # LumoAuth checks who may decide. Pass its answer on, also a refusal.
    return JSONResponse(result, status_code=answer.status_code)


if __name__ == "__main__":
    print(f"inbox: http://localhost:{port}", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")

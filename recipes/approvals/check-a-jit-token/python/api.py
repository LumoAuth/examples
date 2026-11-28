"""An API that approves invoices. It accepts only a just-in-time token that a
person approved for exactly this invoice.

    python approvals/check-a-jit-token/python/api.py
"""
import base64
import json
import os

import requests
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from lumoauth_fastmcp import missing_authorization_details

api = f"{os.environ.get('LUMOAUTH_URL', 'https://app.lumoauth.dev')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"
credentials = (os.environ["API_CLIENT_ID"], os.environ["API_CLIENT_SECRET"])
port = int(os.environ.get("PORT", "3000"))

app = FastAPI()


def introspect(token: str) -> dict:
    """Asks LumoAuth about the token. The answer is "active" only while the
    token is unexpired and not revoked, and while its task still runs."""
    answer = requests.post(f"{api}/oauth/introspect", auth=credentials, data={"token": token}, timeout=10)
    answer.raise_for_status()
    return answer.json()


@app.post("/invoices/{invoice_id}/approve")
def approve(invoice_id: str, request: Request):
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    # An approval has consequences, so the API asks on every call.
    claims = introspect(token) if scheme == "Bearer" and token else {"active": False}
    if not claims.get("active") or claims.get("jit") is not True:
        return JSONResponse(
            {"error": "invalid_token"}, status_code=401, headers={"WWW-Authenticate": 'Bearer error="invalid_token"'}
        )

    # The approval that this call needs: this action, on this invoice.
    needed = {"type": "invoices", "actions": ["approve"], "identifier": invoice_id}
    if missing_authorization_details([needed], claims.get("authorization_details") or []):
        # The hint names the approval to ask for, in the form that the agent sends to LumoAuth.
        return JSONResponse(
            {
                "error": "insufficient_authorization_details",
                "error_description": f"The token does not approve invoice {invoice_id}.",
                "authorization_details_hint": needed,
            },
            status_code=403,
            headers={
                "WWW-Authenticate": 'Bearer error="insufficient_authorization_details"',
                "Insufficient-Authorization-Details": base64.b64encode(json.dumps(needed, separators=(",", ":")).encode()).decode(),
            },
        )

    print(f"{invoice_id}: approved for {claims.get('client_id')}", flush=True)
    return {"invoice": invoice_id, "status": "approved"}


if __name__ == "__main__":
    print(f"invoice api: http://localhost:{port}", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")

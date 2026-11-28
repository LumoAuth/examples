"""A web app that calls the Payouts API for a signed-in person. When the API
asks for a stronger or a more recent sign-in, the app sends the person to
LumoAuth again with the values of the challenge, then repeats the call.

    python sign-in/mfa-and-step-up/python/app.py

Then open http://localhost:3000.
"""

import asyncio
import base64
import hashlib
import os
import re
import secrets
from urllib.parse import urlparse

import requests
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from lumoauth import LumoAuth
from starlette.middleware.sessions import SessionMiddleware

from api import API_RESOURCE, api

APP_URL = os.environ.get("APP_URL", "http://localhost:3000").rstrip("/")
API_URL = os.environ.get("API_URL", "http://localhost:4001").rstrip("/")
REDIRECT_URI = f"{APP_URL}/callback"
CLIENT_ID = os.environ["LUMOAUTH_CLIENT_ID"]

lumo = LumoAuth()
app = FastAPI()
app.add_middleware(SessionMiddleware, secret_key=os.environ["SESSION_SECRET"], same_site="lax", https_only=APP_URL.startswith("https:"))


def start_sign_in(request: Request, step_up: dict | None = None):
    """Sends the browser to LumoAuth. A step-up adds acr_values and max_age."""
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(24)
    url = lumo.auth.authorization_url(
        client_id=CLIENT_ID,
        redirect_uri=REDIRECT_URI,
        state=state,
        code_challenge=challenge,
        extra={"resource": API_RESOURCE, **(step_up or {})},
    )
    # After a step-up, the callback repeats the payout.
    request.session["flow"] = {"verifier": verifier, "state": state, "repeat_payout": bool(step_up)}
    return RedirectResponse(url, status_code=303)


def call_api(request: Request, method: str, path: str):
    return requests.request(method, API_URL + path, headers={"Authorization": f"Bearer {request.session['access_token']}"}, timeout=10)


def parse_challenge(header: str | None) -> dict:
    """Reads the parameters of a challenge, for example acr_values="urn:lumoauth:acr:mfa"."""
    return dict(re.findall(r'(\w+)="([^"]*)"', header or ""))


def send_payout(request: Request, after_step_up: bool = False):
    answer = call_api(request, "POST", "/payouts")
    challenge = parse_challenge(answer.headers.get("www-authenticate"))
    if answer.status_code == 401 and challenge.get("error") == "insufficient_user_authentication":
        print(f'POST /payouts  -> 401 {challenge["error"]}, acr_values="{challenge.get("acr_values")}", max_age="{challenge.get("max_age")}"', flush=True)
        # Ask once. A refusal right after the step-up is shown, not repeated.
        if not after_step_up:
            return start_sign_in(request, {k: challenge[k] for k in ("acr_values", "max_age") if k in challenge})
    if not answer.ok:
        return HTMLResponse(f'<p>The payout was refused ({answer.status_code}).</p><a href="/">Back</a>', status_code=answer.status_code)
    body = answer.json()
    print(f"POST /payouts  -> {answer.status_code} {body['payout']}, signed in with: {' '.join(body['amr'])} ({body['acr']})", flush=True)
    return HTMLResponse(f'<p>Payout sent: {body["amount"]}.</p><a href="/">Back</a>')


@app.get("/login")
def login(request: Request):
    return start_sign_in(request)


@app.get("/callback")
def callback(request: Request, code: str = "", state: str = ""):
    flow = request.session.pop("flow", None)
    if not flow or state != flow["state"]:
        return HTMLResponse("No sign-in in progress.", status_code=400)
    tokens = lumo.auth.exchange_code(
        code,
        REDIRECT_URI,
        client_id=CLIENT_ID,
        client_secret=os.environ.get("LUMOAUTH_CLIENT_SECRET"),
        code_verifier=flow["verifier"],
    )
    request.session["access_token"] = tokens["access_token"]
    if flow["repeat_payout"]:
        return send_payout(request, after_step_up=True)
    return RedirectResponse("/", status_code=303)


@app.get("/")
def home(request: Request):
    if "access_token" not in request.session:
        return HTMLResponse('<p>Nobody is signed in.</p><a href="/login">Sign in</a>')
    answer = call_api(request, "GET", "/balance")
    if not answer.ok:
        return HTMLResponse('<p>The session has ended.</p><a href="/login">Sign in</a>')
    body = answer.json()
    print(f"GET  /balance  -> {answer.status_code}, signed in with: {' '.join(body['amr'])}", flush=True)
    return HTMLResponse(
        f"<p>Balance: {body['balance']}</p>"
        '<form method="post" action="/payouts"><button>Send 250.00 EUR</button></form>'
    )


@app.post("/payouts")
def payouts(request: Request):
    return send_payout(request)


async def main():
    # The API and the app run side by side, each on its own port.
    servers = [
        uvicorn.Server(uvicorn.Config(api, port=urlparse(API_URL).port or 4001, log_level="warning")),
        uvicorn.Server(uvicorn.Config(app, port=urlparse(APP_URL).port or 3000, log_level="warning")),
    ]
    print(f"Listening on {APP_URL}", flush=True)
    await asyncio.gather(*(server.serve() for server in servers))


if __name__ == "__main__":
    asyncio.run(main())

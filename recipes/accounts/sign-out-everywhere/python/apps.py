"""Two applications of one organization, in one process: "Acme Store" and
"Acme Help Center". Sign in to both, then sign out in one of them. LumoAuth
ends its session and sends a logout token to the other application.

    python accounts/sign-out-everywhere/python/apps.py
"""
import asyncio
import os
import secrets
import time
from urllib.parse import urlencode

import jwt
import requests
import uvicorn
from fastapi import FastAPI, Form, Request
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from lumoauth.fastapi import lumo_auth_router
from starlette.middleware.sessions import SessionMiddleware

base_url = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
organization = os.environ["LUMOAUTH_ORG_ID"]

# The discovery document names the issuer and the keys of the organization.
discovery = requests.get(f"{base_url}/orgs/{organization}/api/v1/.well-known/openid-configuration", timeout=10).json()
keys = jwt.PyJWKClient(discovery["jwks_uri"])
LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout"


def build(name: str, port: int, client_id: str) -> FastAPI:
    app = FastAPI()
    # The session of this application is a signed cookie, so the server cannot
    # delete it. It keeps a list of the LumoAuth sessions that ended instead.
    ended_sessions: set[str] = set()
    ended_people: dict[str, float] = {}

    # Each application has its own cookie name: both run on localhost.
    app.add_middleware(SessionMiddleware, secret_key=secrets.token_hex(32), session_cookie=f"session-{port}")
    # The router adds /auth/login, /auth/callback and /auth/logout. This
    # application signs out with its own route /sign-out, below.
    app.include_router(
        lumo_auth_router(base_url=base_url, organization=organization, client_id=client_id),
        prefix="/auth",
    )

    @app.middleware("http")
    async def sign_out_guard(request: Request, call_next):
        """Another site must not be able to sign a person out. This guard covers
        /sign-out and /auth/logout of the router. A GET signs out at once only
        when the browser says that it comes from this app or from a typed
        address. Any other GET gets a page with a button, and a POST must come
        from this app."""
        if request.url.path not in ("/sign-out", "/auth/logout"):
            return await call_next(request)
        site, origin = request.headers.get("sec-fetch-site"), request.headers.get("origin")
        if request.method == "POST":
            if (origin == f"http://localhost:{port}") if origin not in (None, "null") else (site == "same-origin"):
                return await call_next(request)
            return PlainTextResponse("Sign-out refused: the request did not come from this app.", status_code=403)
        if site in ("same-origin", "none"):
            return await call_next(request)
        return HTMLResponse(
            '<p>Do you want to sign out?</p><form method="post"><button>Sign out</button></form>',
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "same-origin",
                # No form-action: Chromium applies it to the redirect to LumoAuth too.
                "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
            },
        )

    def id_token_of(request: Request) -> str | None:
        return (request.session.get("__lumoauth") or {}).get("tokens", {}).get("id_token")

    def signed_in_user(request: Request) -> dict | None:
        state = request.session.get("__lumoauth") or {}
        id_token = id_token_of(request)
        if not state.get("user") or not id_token:
            return None
        claims = jwt.decode(id_token, options={"verify_signature": False})
        if claims.get("sid") in ended_sessions or claims["iat"] <= ended_people.get(claims["sub"], 0):
            request.session.clear()
            return None
        return state["user"]

    @app.post("/backchannel-logout")
    def backchannel_logout(logout_token: str = Form("")) -> Response:
        """LumoAuth calls this address from its own servers, so the request has
        no cookie. The signed logout token is the only proof."""
        try:
            header = jwt.get_unverified_header(logout_token)
            # Verify it as you verify an ID token: signature, issuer and audience.
            token = jwt.decode(
                logout_token,
                keys.get_signing_key_from_jwt(logout_token).key,
                algorithms=["RS256", "ES256", "PS256"],
                issuer=discovery["issuer"],
                audience=client_id,
            )
            if header.get("typ") != "logout+jwt" or LOGOUT_EVENT not in token.get("events", {}) or "nonce" in token:
                raise ValueError("not a logout token")
            if not (token.get("sid") or token.get("sub")):
                raise ValueError("no session and no person")
        except Exception:
            return JSONResponse({"error": "invalid_request"}, status_code=400)
        # A token with no sid ends every session of the person.
        if token.get("sid"):
            ended_sessions.add(token["sid"])
        else:
            ended_people[token["sub"]] = time.time()
        print(f"{name}: logout token accepted, session ended", flush=True)
        return Response(status_code=200, headers={"Cache-Control": "no-store"})

    @app.api_route("/sign-out", methods=["GET", "POST"])
    def sign_out(request: Request) -> RedirectResponse:
        """End the session here, then at LumoAuth: redirect to the end-session
        endpoint with the ID token as the hint. The button on the confirmation
        page of sign_out_guard sends a POST."""
        id_token = id_token_of(request)
        request.session.clear()
        query = {"post_logout_redirect_uri": f"http://localhost:{port}/"}
        if id_token:
            query["id_token_hint"] = id_token
        return RedirectResponse(f"{discovery['end_session_endpoint']}?{urlencode(query)}", status_code=302)

    @app.get("/", response_class=HTMLResponse)
    def home(request: Request) -> str:
        user = signed_in_user(request)
        if user:
            return f'<h1>{name}</h1><p>Signed in as {user["email"]}.</p><p><a href="/sign-out">Sign out</a></p>'
        return f'<h1>{name}</h1><p>Signed out.</p><p><a href="/auth/login">Sign in</a></p>'

    print(f"{name}: http://localhost:{port}", flush=True)
    return app


async def main() -> None:
    apps = [
        ("Acme Store", int(os.environ.get("STORE_PORT", 3001)), os.environ["STORE_CLIENT_ID"]),
        ("Acme Help Center", int(os.environ.get("HELP_PORT", 3002)), os.environ["HELP_CLIENT_ID"]),
    ]
    servers = [
        uvicorn.Server(uvicorn.Config(build(name, port, client_id), port=port, log_level="warning"))
        for name, port, client_id in apps
    ]
    await asyncio.gather(*(server.serve() for server in servers))


asyncio.run(main())

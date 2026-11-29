"""A FastAPI app with sign-in: the hosted sign-in page, a session, a protected
page, a protected API route and sign-out.

    python sign-in/fastapi/python/main.py
"""
import os
from urllib.parse import urlencode, urlsplit

import uvicorn
from fastapi import Depends, FastAPI, Request
from fastapi.responses import HTMLResponse, PlainTextResponse, RedirectResponse
from starlette.middleware.sessions import SessionMiddleware

from lumoauth.fastapi import User, get_current_user, lumo_auth_router, require_auth

APP_URL = os.environ.get("APP_URL", "http://localhost:8000").rstrip("/")
LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
ORG_ID = os.environ["LUMOAUTH_ORG_ID"]

app = FastAPI()

# The router keeps its data in the session of Starlette. Add the session
# middleware, or /auth/login answers 500.
app.add_middleware(
    SessionMiddleware,
    secret_key=os.environ["SESSION_SECRET"],
    https_only=APP_URL.startswith("https:"),
)


# Another site must not be able to sign a person out. This guard covers
# /signout and /auth/logout of the router. A GET signs out at once only when
# the browser says that it comes from this app or from a typed address. Any
# other GET gets a page with a button, and a POST must come from this app.
@app.middleware("http")
async def sign_out_guard(request: Request, call_next):
    if request.url.path not in ("/signout", "/auth/logout"):
        return await call_next(request)
    site, origin = request.headers.get("sec-fetch-site"), request.headers.get("origin")
    if request.method == "POST":
        if (origin == APP_URL) if origin not in (None, "null") else (site == "same-origin"):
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


# Adds /auth/login, /auth/callback and /auth/logout.
app.include_router(
    lumo_auth_router(
        base_url=LUMOAUTH_URL,
        organization=ORG_ID,
        client_id=os.environ["LUMOAUTH_CLIENT_ID"],
        client_secret=os.environ["LUMOAUTH_CLIENT_SECRET"],
        callback_path="/auth/callback",
    ),
    prefix="/auth",
)


# A public page. get_current_user returns the signed-in person, or None.
@app.get("/", response_class=HTMLResponse)
def home(user: User | None = Depends(get_current_user)):
    if user is None:
        return '<p>Nobody is signed in.</p><a href="/auth/login">Sign in</a>'
    return (
        f"<p>Signed in as {user.email}.</p>"
        '<p><a href="/dashboard">Dashboard</a> · <a href="/api/me">Profile as JSON</a>'
        ' · <a href="/signout">Sign out</a></p>'
    )


# A protected page: a signed-out visitor goes to sign-in and comes back here.
@app.get("/dashboard", response_class=HTMLResponse)
def dashboard(user: User | None = Depends(get_current_user)):
    if user is None:
        return RedirectResponse("/auth/login?return_to=/dashboard", status_code=302)
    return f'<h1>Dashboard</h1><p>User ID: {user.sub}</p><a href="/">Home</a>'


# A protected API route: require_auth() answers 401 without a session.
@app.get("/api/me")
def me(user: User = Depends(require_auth())):
    return {"sub": user.sub, "email": user.email, "name": user.name}


# require_auth() can also ask for scopes of the token: 403 when one is missing.
@app.get("/api/email")
def email(user: User = Depends(require_auth(scopes=["email"]))):
    return {"email": user.email}


# /auth/logout of the router clears only the session of this app. This route
# also ends the session at LumoAuth: it sends the browser to the logout
# endpoint with the ID token, and LumoAuth sends it back to the home page.
# The button on the confirmation page of sign_out_guard sends a POST.
@app.api_route("/signout", methods=["GET", "POST"])
def sign_out(request: Request):
    # The router keeps its data under the key "__lumoauth" of the session.
    tokens = request.session.pop("__lumoauth", {}).get("tokens", {})
    if not tokens.get("id_token"):
        return RedirectResponse("/", status_code=302)
    query = urlencode({"id_token_hint": tokens["id_token"], "post_logout_redirect_uri": f"{APP_URL}/"})
    return RedirectResponse(f"{LUMOAUTH_URL}/orgs/{ORG_ID}/api/v1/oauth/logout?{query}", status_code=302)


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=urlsplit(APP_URL).port or 8000)

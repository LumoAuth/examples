import hashlib
import secrets
from base64 import urlsafe_b64encode

import jwt
from cachelib import FileSystemCache
from flask import Flask, abort, redirect, render_template, request, session, url_for
from flask_session import Session
from flask_wtf import CSRFProtect
from lumoauth import LumoAuthApiError

from auth import (
    APP_URL,
    CLIENT,
    REDIRECT_URI,
    load_user,
    login_required,
    lumo,
    permission_required,
    setting,
    tokens_of,
    verify_id_token,
)

app = Flask(__name__)
app.config.update(
    SECRET_KEY=setting("SECRET_KEY"),
    # The tokens are in the session, and the session is in a file that only
    # this user of the computer can read. The browser holds only its random key.
    SESSION_TYPE="cachelib",
    SESSION_CACHELIB=FileSystemCache(".sessions", threshold=0),
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=APP_URL.startswith("https:"),
    PERMANENT_SESSION_LIFETIME=7 * 24 * 60 * 60,
    # Saves a session only after a change. Otherwise a slow request could
    # replace new tokens with the old ones.
    SESSION_REFRESH_EACH_REQUEST=False,
)
Session(app)
CSRFProtect(app)  # Every POST needs the token of a form of this app.
app.before_request(load_user)


@app.get("/")
def home():
    return render_template("home.html")


@app.get("/profile")
@login_required
def profile():
    return render_template("profile.html")


@app.get("/editor")
@permission_required("documents.edit")
def editor():
    return render_template("editor.html")


@app.get("/auth/login")
def login():
    state, nonce, code_verifier = (secrets.token_urlsafe(48) for _ in range(3))
    session["signin"] = {"state": state, "nonce": nonce, "code_verifier": code_verifier}
    digest = hashlib.sha256(code_verifier.encode()).digest()
    return redirect(
        lumo.auth.authorization_url(
            redirect_uri=REDIRECT_URI,
            state=state,
            code_challenge=urlsafe_b64encode(digest).rstrip(b"=").decode(),
            extra={"nonce": nonce},
        )
    )


@app.get("/auth/callback")
def callback():
    failed = "The sign-in was not completed. Go to the start page and sign in again."
    signin = session.pop("signin", None)  # A callback works once.
    code = request.args.get("code")
    # No code: the person cancelled. Another state: the answer is not for this browser.
    if not signin or not code or request.args.get("state") != signin["state"]:
        abort(400, failed)
    try:
        answer = lumo.auth.exchange_code(
            code, REDIRECT_URI, code_verifier=signin["code_verifier"], **CLIENT
        )
        claims = verify_id_token(answer.get("id_token", ""), signin["nonce"])
    except (LumoAuthApiError, jwt.PyJWTError) as error:
        app.logger.warning("Sign-in failed: %s", error)
        abort(400, failed)

    session.clear()
    session["user"] = {"id": claims["sub"], "email": claims.get("email")}
    session["tokens"] = tokens_of(answer)
    # A new key, so that a key from before the sign-in is worth nothing.
    app.session_interface.regenerate(session)
    return redirect(url_for("home"))


# POST only, and CSRFProtect checks the token of the form: another site cannot
# sign the person out.
@app.post("/auth/logout")
def logout():
    tokens = session.get("tokens")
    session.clear()
    if not tokens:
        return redirect(url_for("home"))
    if "refresh_token" in tokens:
        lumo.auth.revoke(tokens["refresh_token"], token_type_hint="refresh_token", **CLIENT)
    # Ends the LumoAuth session too, and then returns to the start page.
    return redirect(
        lumo.auth.end_session_url(
            id_token_hint=tokens.get("id_token"),
            post_logout_redirect_uri=f"{APP_URL}/",
        )
    )


@app.errorhandler(400)
@app.errorhandler(403)
def refused(error):
    return render_template("error.html", error=error), error.code

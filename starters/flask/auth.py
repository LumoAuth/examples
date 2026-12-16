"""What the app needs from LumoAuth: sign-in, fresh tokens and permissions."""

import os
import threading
import time
from concurrent.futures import Future
from functools import wraps

import jwt
from dotenv import load_dotenv
from flask import abort, g, redirect, session, url_for
from lumoauth import LumoAuth, LumoAuthApiError, LumoAuthAuthenticationError

load_dotenv()


def setting(name):
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"{name} is missing. Copy .env.example to .env and fill it in.")
    return value


REFRESH_BEFORE = 60  # seconds

APP_URL = (os.environ.get("APP_URL") or "http://localhost:3000").rstrip("/")
REDIRECT_URI = f"{APP_URL}/auth/callback"
CLIENT = {
    "client_id": setting("LUMOAUTH_CLIENT_ID"),
    # Empty for a public (PKCE-only) client such as the Starter App.
    "client_secret": os.environ.get("LUMOAUTH_CLIENT_SECRET") or None,
}
ORGANIZATION = {
    "base_url": os.environ.get("LUMOAUTH_URL") or "https://app.lumoauth.dev",
    "org_id": setting("LUMOAUTH_ORG_ID"),
}

lumo = LumoAuth(**ORGANIZATION, **CLIENT)
_keys = jwt.PyJWKClient(f"{lumo.issuer}/.well-known/jwks.json")


def verify_id_token(id_token, nonce):
    """Check the ID token of a sign-in: signature, issuer, audience, expiry and nonce."""
    claims = jwt.decode(
        id_token,
        _keys.get_signing_key_from_jwt(id_token),
        issuer=lumo.issuer,
        audience=CLIENT["client_id"],
        options={"require": ["exp", "sub"]},
    )
    if claims.get("nonce") != nonce:
        raise jwt.InvalidTokenError("The ID token belongs to another sign-in.")
    return claims


def tokens_of(answer):
    """The part of a token answer that the session keeps."""
    tokens = {
        "access_token": answer["access_token"],
        "expires_at": time.time() + answer["expires_in"],
        "refresh_token": answer.get("refresh_token"),
        "id_token": answer.get("id_token"),
    }
    return {name: value for name, value in tokens.items() if value}


def load_user():
    """Set `g.user`. Runs before each request, and renews a token that expires soon."""
    g.user = session.get("user")
    if g.user and session["tokens"]["expires_at"] - time.time() < REFRESH_BEFORE:
        answer = _refresh(session["tokens"].get("refresh_token"))
        if answer:
            session["tokens"] = {**session["tokens"], **tokens_of(answer)}
        else:
            session.clear()
            g.user = None


# A refresh token works once: LumoAuth ends the session when it sees one again.
# Requests that the browser sends at the same time read the same session, so
# they share one refresh. The threads of one process can do that. With several
# processes, use a lock in the store of the sessions, for example in Redis.
_refreshes = {}
_lock = threading.Lock()


def _refresh(refresh_token):
    if not refresh_token:
        return None
    with _lock:
        pending = _refreshes.get(refresh_token)
        first = pending is None
        if first:
            pending = _refreshes[refresh_token] = Future()
    if first:
        try:
            pending.set_result(lumo.auth.refresh_token(refresh_token, **CLIENT))
        except Exception as error:
            if isinstance(error, LumoAuthApiError) and error.code == "invalid_grant":
                pending.set_result(None)  # Expired or revoked: the person signs in again.
            else:
                _refreshes.pop(refresh_token)  # For example a network error: the next request tries again.
                pending.set_exception(error)
        forget = threading.Timer(60, _refreshes.pop, (refresh_token, None))
        forget.daemon = True
        forget.start()
    return pending.result()


def login_required(view):
    """Send a signed-out person to the sign-in."""

    @wraps(view)
    def wrapper(*args, **kwargs):
        if g.user is None:
            return redirect(url_for("login"))
        return view(*args, **kwargs)

    return wrapper


def permission_required(permission):
    """Answer 403 when the signed-in person does not hold the permission.

    LumoAuth answers for each request, so a change of roles applies at once.
    """

    def decorator(view):
        @wraps(view)
        @login_required
        def wrapper(*args, **kwargs):
            access_token = session["tokens"]["access_token"]
            person = LumoAuth(**ORGANIZATION, token_provider=lambda: access_token)
            try:
                allowed = person.permissions.check(permission)
            except LumoAuthAuthenticationError:
                # The access token was revoked, for example because the LumoAuth session ended.
                session.clear()
                return redirect(url_for("login"))
            if not allowed:
                abort(403, f"You need the permission {permission}.")
            return view(*args, **kwargs)

        return wrapper

    return decorator

"""What the project needs from LumoAuth: sign-in, fresh tokens and permissions."""

import time
from functools import wraps

import jwt
from django.conf import settings
from django.contrib.auth import logout
from django.contrib.auth.views import redirect_to_login
from django.contrib.sessions.models import Session
from django.core.exceptions import PermissionDenied
from django.db import transaction
from lumoauth import LumoAuth, LumoAuthApiError, LumoAuthAuthenticationError

REFRESH_BEFORE = 60  # seconds

REDIRECT_URI = f"{settings.APP_URL}/auth/callback"
CLIENT = {
    "client_id": settings.LUMOAUTH_CLIENT_ID,
    "client_secret": settings.LUMOAUTH_CLIENT_SECRET,
}
ORGANIZATION = {"base_url": settings.LUMOAUTH_URL, "org_id": settings.LUMOAUTH_ORG_ID}

lumo = LumoAuth(**ORGANIZATION, **CLIENT)
_keys = jwt.PyJWKClient(f"{lumo.issuer}/.well-known/jwks.json")


def verify_id_token(id_token, nonce):
    """Check the ID token of a sign-in: signature, issuer, audience, expiry and nonce."""
    claims = jwt.decode(
        id_token,
        _keys.get_signing_key_from_jwt(id_token),
        issuer=lumo.issuer,
        audience=settings.LUMOAUTH_CLIENT_ID,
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


def fresh_tokens_middleware(get_response):
    """Renew an access token that expires soon. Without a new one, the person is signed out."""

    def middleware(request):
        tokens = request.session.get("tokens")
        if tokens and _expires_soon(tokens):
            tokens = _renew(request.session.session_key)
            if tokens:
                request.session["tokens"] = tokens
            else:
                logout(request)
        return get_response(request)

    return middleware


def _expires_soon(tokens):
    return tokens["expires_at"] - time.time() < REFRESH_BEFORE


def _renew(session_key):
    # A refresh token works once: LumoAuth ends the session when it sees one
    # again. The lock lets one request of a session refresh, also with several
    # processes. The others wait, and then find the new tokens.
    with transaction.atomic():
        row = Session.objects.select_for_update().filter(pk=session_key).first()
        data = row.get_decoded() if row else {}
        tokens = data.get("tokens")
        if not tokens or not _expires_soon(tokens):
            return tokens
        if "refresh_token" not in tokens:
            return None
        try:
            answer = lumo.auth.refresh_token(tokens["refresh_token"], **CLIENT)
        except LumoAuthApiError as error:
            if error.code == "invalid_grant":  # Expired or revoked: the person signs in again.
                return None
            raise
        data["tokens"] = {**tokens, **tokens_of(answer)}
        row.session_data = Session.objects.encode(data)
        row.save(update_fields=["session_data"])
        return data["tokens"]


def permission_required(permission):
    """Answer 403 when the signed-in person does not hold the permission.

    LumoAuth answers for each request, so a change of roles applies at once.
    """

    def decorator(view):
        @wraps(view)
        def wrapper(request, *args, **kwargs):
            access_token = request.session["tokens"]["access_token"]
            person = LumoAuth(**ORGANIZATION, token_provider=lambda: access_token)
            try:
                allowed = person.permissions.check(permission)
            except LumoAuthAuthenticationError:
                # The access token was revoked, for example because the LumoAuth session ended.
                logout(request)
                return redirect_to_login(request.get_full_path())
            if not allowed:
                raise PermissionDenied(f"You need the permission {permission}.")
            return view(request, *args, **kwargs)

        return wrapper

    return decorator

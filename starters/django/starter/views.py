import hashlib
import logging
import secrets
from base64 import urlsafe_b64encode

import jwt
from django.conf import settings
from django.contrib import auth
from django.contrib.auth.decorators import login_not_required
from django.shortcuts import redirect, render
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_GET, require_POST
from lumoauth import LumoAuthApiError

from .auth import CLIENT, REDIRECT_URI, lumo, permission_required, tokens_of, verify_id_token

logger = logging.getLogger(__name__)


@login_not_required
@require_GET
def home(request):
    return render(request, "home.html")


# Protected by LoginRequiredMiddleware.
@require_GET
def profile(request):
    return render(request, "profile.html")


@require_GET
@permission_required("documents.edit")
def editor(request):
    return render(request, "editor.html")


@login_not_required
@require_GET
def login(request):
    # Only a path of this app: otherwise a link could lead to another site after the sign-in.
    next_path = request.GET.get("next", "/")
    if not url_has_allowed_host_and_scheme(next_path, allowed_hosts=None):
        next_path = "/"
    state, nonce, code_verifier = (secrets.token_urlsafe(48) for _ in range(3))
    request.session["signin"] = {
        "state": state,
        "nonce": nonce,
        "code_verifier": code_verifier,
        "next": next_path,
    }
    digest = hashlib.sha256(code_verifier.encode()).digest()
    return redirect(
        lumo.auth.authorization_url(
            redirect_uri=REDIRECT_URI,
            state=state,
            code_challenge=urlsafe_b64encode(digest).rstrip(b"=").decode(),
            extra={"nonce": nonce},
        )
    )


@login_not_required
@require_GET
def callback(request):
    signin = request.session.pop("signin", None)  # A callback works once.
    code = request.GET.get("code")
    # No code: the person cancelled. Another state: the answer is not for this browser.
    if not signin or not code or request.GET.get("state") != signin["state"]:
        return render(request, "sign_in_failed.html", status=400)
    try:
        answer = lumo.auth.exchange_code(
            code, REDIRECT_URI, code_verifier=signin["code_verifier"], **CLIENT
        )
        claims = verify_id_token(answer.get("id_token", ""), signin["nonce"])
    except (LumoAuthApiError, jwt.PyJWTError) as error:
        logger.warning("Sign-in failed: %s", error)
        return render(request, "sign_in_failed.html", status=400)

    # The Django user of this person. `sub` never changes; an email address can.
    user, created = auth.get_user_model().objects.update_or_create(
        username=claims["sub"], defaults={"email": claims.get("email", "")}
    )
    if created:
        user.set_unusable_password()
        user.save()
    auth.login(request, user)  # Also gives the session a new key.
    request.session["tokens"] = tokens_of(answer)
    return redirect(signin["next"])


# POST only, and CsrfViewMiddleware checks the token of the form: another site
# cannot sign the person out.
@login_not_required
@require_POST
def logout(request):
    tokens = request.session.get("tokens")
    auth.logout(request)
    if not tokens:
        return redirect("home")
    if "refresh_token" in tokens:
        lumo.auth.revoke(tokens["refresh_token"], token_type_hint="refresh_token", **CLIENT)
    # Ends the LumoAuth session too, and then returns to the start page.
    return redirect(
        lumo.auth.end_session_url(
            id_token_hint=tokens.get("id_token"),
            post_logout_redirect_uri=f"{settings.APP_URL}/",
        )
    )

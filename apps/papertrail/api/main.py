"""Papertrail Documents API (FastAPI + lumoauth).

Every protected route verifies the incoming LumoAuth JWT access token locally
with `lumoauth.fastapi` / `lumoauth.verify` against the organization's JWKS,
then asks LumoAuth Zanzibar (`POST /api/v1/authz/zanzibar/check`) and OpenID
AuthZEN (`POST /api/v1/authz/v1/evaluation`) before returning or modifying any
folder or document.

Run locally:
    uvicorn main:app --reload --port 8000
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from lumoauth.errors import LumoAuthApiError, LumoAuthTokenError
from lumoauth.fastapi import AccessTokenClaims, parse_authorization, require_access_token
from lumoauth.verify import AccessTokenVerifier, DpopRequest
from pydantic import BaseModel, Field

from rebac import (
    RebacService,
    TraceRecorder,
    collect_tree_subjects,
    describe_paths_for_subject,
    format_tuple_spec,
)
from store import DocumentStore

# Load the shared root `.env` first, then allow a local `api/.env` override.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv()

LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").strip().rstrip("/")
LUMOAUTH_ORG_ID = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
LUMOAUTH_API_KEY = os.environ.get("LUMOAUTH_API_KEY", "").strip()
LUMOAUTH_CLIENT_ID = os.environ.get("LUMOAUTH_CLIENT_ID", "").strip()
WEB_URL = os.environ.get("WEB_URL", "http://localhost:5173").strip().rstrip("/")
API_AUDIENCE = os.environ.get("API_AUDIENCE", "http://localhost:8000").strip().rstrip("/")
DESIGN_GROUP_SLUG = os.environ.get("DESIGN_GROUP_SLUG", "design-team").strip() or "design-team"

ISSUER = f"{LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/api/v1" if LUMOAUTH_ORG_ID else ""
PORTAL_BASE = f"{LUMOAUTH_URL}/orgs/{LUMOAUTH_ORG_ID}/portal" if LUMOAUTH_ORG_ID else ""

store = DocumentStore(os.environ.get("PAPERTRAIL_DB_PATH") or None)
rebac = RebacService(
    base_url=LUMOAUTH_URL,
    org_id=LUMOAUTH_ORG_ID,
    api_key=LUMOAUTH_API_KEY,
    client_id=LUMOAUTH_CLIENT_ID,
)

# Primary verifier enforces RFC 8707 `aud = API_AUDIENCE` (requested via
# `signInWithRedirect({ resource: API_AUDIENCE })`). A secondary verifier
# targeting `LUMOAUTH_CLIENT_ID` handles tokens obtained after a magic-link
# auto-redirect where `@lumoauth/react` sends no explicit `resource` parameter.
_primary_token_dep = (
    require_access_token(issuer=ISSUER, resource=API_AUDIENCE) if ISSUER else None
)
_client_aud_verifier = (
    AccessTokenVerifier(ISSUER, LUMOAUTH_CLIENT_ID)
    if ISSUER and LUMOAUTH_CLIENT_ID and LUMOAUTH_CLIENT_ID != API_AUDIENCE
    else None
)


async def verify_token(request: Request) -> AccessTokenClaims:
    """Verifies the caller's LumoAuth `at+jwt` access token locally via JWKS."""
    if _primary_token_dep is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": "service_unconfigured",
                "error_description": "Set LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env first.",
            },
        )
    try:
        return await _primary_token_dep(request)
    except HTTPException as primary_exc:
        detail = primary_exc.detail if isinstance(primary_exc.detail, dict) else {}
        if (
            primary_exc.status_code == status.HTTP_401_UNAUTHORIZED
            and detail.get("code") == "TOKEN_WRONG_AUDIENCE"
            and _client_aud_verifier is not None
        ):
            scheme, raw_token = parse_authorization(request.headers.get("authorization"))
            if raw_token:
                try:
                    claims = _client_aud_verifier.verify(
                        raw_token,
                        dpop=DpopRequest(
                            method=request.method,
                            url=str(request.url),
                            proof=request.headers.get("dpop"),
                            scheme=scheme or "Bearer",
                        ),
                    )
                    request.state.lumoauth_claims = claims
                    return claims
                except LumoAuthTokenError:
                    pass
        raise primary_exc


def seeded_directory() -> List[Dict[str, str]]:
    """Returns the fictional seeded Northwind Labs people configured in `.env`."""
    people: List[Dict[str, str]] = []
    specs = [
        (
            "author",
            "Maya Chen",
            "Author (Owner)",
            os.environ.get("AUTHOR_USER_ID", "").strip(),
            os.environ.get("AUTHOR_EMAIL", "maya.chen@northwind-labs.example").strip(),
        ),
        (
            "teammate",
            "Liam Patel",
            f"Teammate ({DESIGN_GROUP_SLUG})",
            os.environ.get("TEAMMATE_USER_ID", "").strip(),
            os.environ.get("TEAMMATE_EMAIL", "liam.patel@northwind-labs.example").strip(),
        ),
        (
            "guest",
            "Samira Reyes",
            "External Guest (Magic link)",
            os.environ.get("GUEST_USER_ID", "").strip(),
            os.environ.get("GUEST_EMAIL", "samira.reyes@partner-studio.example").strip(),
        ),
    ]
    for key, name, role, user_id, email in specs:
        people.append({"key": key, "name": name, "role": role, "id": user_id, "email": email})
    return people


def caller_summary(claims: AccessTokenClaims) -> Dict[str, Any]:
    return {
        "sub": claims.sub,
        "iss": claims.iss,
        "aud": list(claims.aud),
        "client_id": claims.client_id,
        "scopes": list(claims.scopes),
        "email": claims.claims.get("email"),
        "name": claims.claims.get("name"),
        "iat": claims.iat,
        "exp": claims.exp,
    }


def _handle_lumo_error(exc: Exception, trace: TraceRecorder) -> HTTPException:
    if isinstance(exc, LumoAuthApiError):
        return HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "error": "lumoauth_api_error",
                "message": exc.message,
                "upstream_status": exc.status_code,
                "trace": trace.steps,
            },
        )
    if isinstance(exc, httpx.HTTPStatusError):
        return HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "error": "lumoauth_http_error",
                "message": str(exc),
                "upstream_status": exc.response.status_code,
                "trace": trace.steps,
            },
        )
    return HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail={"error": "lumoauth_unavailable", "message": str(exc), "trace": trace.steps},
    )


# ── Pydantic Request Models ────────────────────────────────────────────


class CreateFolderRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)


class CreateDocumentRequest(BaseModel):
    folder_id: str = Field(..., min_length=1)
    title: str = Field(..., min_length=1, max_length=160)
    content: str = Field(default="")


class UpdateDocumentRequest(BaseModel):
    title: Optional[str] = Field(default=None, max_length=160)
    content: Optional[str] = None


class CreateCommentRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=1000)


class ShareRequest(BaseModel):
    object_namespace: str = Field(..., pattern="^(folder|document)$")
    object_id: str = Field(..., min_length=1)
    relation: str = Field(..., pattern="^(viewer|editor|owner)$")
    user_namespace: str = Field(..., pattern="^(user|group)$")
    user_id: str = Field(..., min_length=1)
    user_relation: str = Field(default="")
    label: str = Field(default="")


class GuestInviteRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)
    guest_user_id: Optional[str] = Field(default=None)


class ReplayMatrixRequest(BaseModel):
    document_id: str = Field(..., min_length=1)
    relation: str = Field(default="viewer", pattern="^(viewer|editor|owner)$")


# ── FastAPI App ────────────────────────────────────────────────────────

app = FastAPI(
    title="Papertrail Documents API",
    description="ReBAC document collaboration API powered by LumoAuth Zanzibar and AuthZEN.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[WEB_URL, "http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> Dict[str, Any]:
    missing: List[str] = []
    if not LUMOAUTH_ORG_ID:
        missing.append("LUMOAUTH_ORG_ID")
    if not LUMOAUTH_API_KEY:
        missing.append("LUMOAUTH_API_KEY")
    if not LUMOAUTH_CLIENT_ID:
        missing.append("LUMOAUTH_CLIENT_ID")
    return {
        "status": "ok",
        "service": "papertrail-api",
        "configured": len(missing) == 0,
        "missing": missing,
        "lumoauthUrl": LUMOAUTH_URL,
        "orgId": LUMOAUTH_ORG_ID or None,
        "issuer": ISSUER or None,
        "apiAudience": API_AUDIENCE,
        "portal": {
            "home": PORTAL_BASE or None,
            "apiKeys": f"{PORTAL_BASE}/settings/api-keys" if PORTAL_BASE else None,
            "applications": f"{PORTAL_BASE}/applications" if PORTAL_BASE else None,
            "zanzibarOverview": f"{PORTAL_BASE}/zanzibar/" if PORTAL_BASE else None,
            "zanzibarNamespacesCreate": f"{PORTAL_BASE}/zanzibar/namespaces/create" if PORTAL_BASE else None,
            "zanzibarTuples": f"{PORTAL_BASE}/zanzibar/tuples" if PORTAL_BASE else None,
            "zanzibarTuplesCreate": f"{PORTAL_BASE}/zanzibar/tuples/create" if PORTAL_BASE else None,
            "zanzibarTester": f"{PORTAL_BASE}/zanzibar/tester" if PORTAL_BASE else None,
        },
        "designGroupSlug": DESIGN_GROUP_SLUG,
        "people": seeded_directory(),
    }


@app.get("/workspace")
def get_workspace(claims: AccessTokenClaims = Depends(verify_token)) -> Dict[str, Any]:
    """Lists folders and documents with live LumoAuth AuthZEN access decisions.

    LumoAuth Zanzibar has no list-objects endpoint, so Papertrail asks AuthZEN
    in a single boxcarred batch (`POST /api/v1/authz/v1/evaluations`) which
    folders and documents the signed-in user can view and edit.
    """
    trace = TraceRecorder()
    folders = store.list_folders()
    documents = store.list_documents()

    eval_items: List[Dict[str, Any]] = []
    for folder in folders:
        eval_items.append(
            {"action": {"name": "viewer"}, "resource": {"type": "folder", "id": folder["id"]}}
        )
        eval_items.append(
            {"action": {"name": "editor"}, "resource": {"type": "folder", "id": folder["id"]}}
        )
    for doc in documents:
        eval_items.append(
            {"action": {"name": "viewer"}, "resource": {"type": "document", "id": doc["id"]}}
        )
        eval_items.append(
            {"action": {"name": "editor"}, "resource": {"type": "document", "id": doc["id"]}}
        )

    try:
        decisions = rebac.authzen_evaluations(
            evaluations=eval_items,
            defaults={"subject": {"type": "user", "id": claims.sub}},
            trace=trace,
            title=f"Evaluate workspace access for user:{claims.sub} via AuthZEN batch",
        )
        can_comment = rebac.rbac_permission_check(
            "papertrail.documents.comment", claims.sub, trace=trace
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    idx = 0
    enriched_folders: List[Dict[str, Any]] = []
    for folder in folders:
        can_view = bool(decisions[idx].get("decision", False)) if idx < len(decisions) else False
        can_edit = bool(decisions[idx + 1].get("decision", False)) if idx + 1 < len(decisions) else False
        idx += 2
        enriched_folders.append(
            {
                **folder,
                "access": {"viewer": can_view, "editor": can_edit},
                "shares": store.list_shares("folder", folder["id"]),
            }
        )

    enriched_docs: List[Dict[str, Any]] = []
    for doc in documents:
        can_view = bool(decisions[idx].get("decision", False)) if idx < len(decisions) else False
        can_edit = bool(decisions[idx + 1].get("decision", False)) if idx + 1 < len(decisions) else False
        idx += 2
        enriched_docs.append(
            {
                "id": doc["id"],
                "folder_id": doc["folder_id"],
                "title": doc["title"],
                "owner_id": doc["owner_id"],
                "updated_at": doc["updated_at"],
                "access": {"viewer": can_view, "editor": can_edit},
            }
        )

    return {
        "caller": caller_summary(claims),
        "canComment": can_comment,
        "folders": enriched_folders,
        "documents": enriched_docs,
        "people": seeded_directory(),
        "designGroupSlug": DESIGN_GROUP_SLUG,
        "portalBase": PORTAL_BASE,
        "trace": trace.steps,
    }


@app.post("/folders", status_code=status.HTTP_201_CREATED)
def create_folder(
    body: CreateFolderRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Creates a folder and returns the `owner` tuple to record in LumoAuth."""
    trace = TraceRecorder()
    folder = store.create_folder(body.name, body.description, claims.sub)
    owner_tuple = format_tuple_spec(
        object_namespace="folder",
        object_id=folder["id"],
        relation="owner",
        user_namespace="user",
        user_id=claims.sub,
        portal_base=PORTAL_BASE,
    )
    return {
        "folder": folder,
        "requiredTuples": [owner_tuple],
        "portalSyncRequired": True,
        "note": (
            "LumoAuth authors relation tuples in the portal. Add this owner tuple so "
            "Zanzibar checks recognize your ownership on the new folder."
        ),
        "trace": trace.steps,
    }


@app.post("/documents", status_code=status.HTTP_201_CREATED)
def create_document(
    body: CreateDocumentRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Creates a document inside a folder after checking `folder:<id>#editor`."""
    trace = TraceRecorder()
    folder = store.get_folder(body.folder_id)
    if folder is None:
        raise HTTPException(status_code=404, detail={"error": "folder_not_found"})

    try:
        can_edit_folder, _ = rebac.zanzibar_check(
            f"folder:{folder['id']}",
            "editor",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Verify caller can create documents in folder:{folder['id']}",
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    if not can_edit_folder:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": "forbidden",
                "message": f"You need the editor or owner relation on folder:{folder['id']} to add documents.",
                "trace": trace.steps,
            },
        )

    doc = store.create_document(folder["id"], body.title, body.content, claims.sub)
    required_tuples = [
        format_tuple_spec(
            object_namespace="document",
            object_id=doc["id"],
            relation="owner",
            user_namespace="user",
            user_id=claims.sub,
            portal_base=PORTAL_BASE,
        ),
        format_tuple_spec(
            object_namespace="document",
            object_id=doc["id"],
            relation="parent",
            user_namespace="folder",
            user_id=folder["id"],
            portal_base=PORTAL_BASE,
        ),
    ]
    return {
        "document": doc,
        "requiredTuples": required_tuples,
        "portalSyncRequired": True,
        "note": (
            "Add both tuples (owner and parent) in the LumoAuth portal so Zanzibar "
            "grants you ownership and inherits viewers from the parent folder."
        ),
        "trace": trace.steps,
    }


@app.get("/documents/{doc_id}")
def read_document(
    doc_id: str,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Reads a document only when LumoAuth Zanzibar confirms `viewer` access."""
    trace = TraceRecorder()
    doc = store.get_document(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail={"error": "document_not_found"})

    try:
        can_view, _ = rebac.zanzibar_check(
            f"document:{doc_id}",
            "viewer",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Check Zanzibar viewer relation on document:{doc_id}",
        )
        authzen_res = rebac.authzen_evaluate(
            subject_id=claims.sub,
            action="viewer",
            resource_type="document",
            resource_id=doc_id,
            trace=trace,
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    if not can_view or not authzen_res.get("decision", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": "forbidden",
                "message": (
                    f"Access denied: user:{claims.sub} does not hold the viewer relation "
                    f"on document:{doc_id}."
                ),
                "object": f"document:{doc_id}",
                "relation": "viewer",
                "subject": f"user:{claims.sub}",
                "portalTuplesUrl": f"{PORTAL_BASE}/zanzibar/tuples",
                "trace": trace.steps,
            },
        )

    try:
        can_edit, _ = rebac.zanzibar_check(
            f"document:{doc_id}",
            "editor",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Check Zanzibar editor relation on document:{doc_id}",
        )
        can_own, _ = rebac.zanzibar_check(
            f"document:{doc_id}",
            "owner",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Check Zanzibar owner relation on document:{doc_id}",
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    return {
        "document": doc,
        "folder": store.get_folder(doc["folder_id"]),
        "access": {"viewer": can_view, "editor": can_edit, "owner": can_own},
        "comments": store.list_comments(doc_id),
        "shares": store.list_shares("document", doc_id) + store.list_shares("folder", doc["folder_id"]),
        "trace": trace.steps,
    }


@app.put("/documents/{doc_id}")
def update_document(
    doc_id: str,
    body: UpdateDocumentRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Saves document edits only when LumoAuth confirms `editor` (or `owner`) access."""
    trace = TraceRecorder()
    doc = store.get_document(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail={"error": "document_not_found"})

    try:
        can_edit, _ = rebac.zanzibar_check(
            f"document:{doc_id}",
            "editor",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Check Zanzibar editor relation before saving document:{doc_id}",
        )
        authzen_res = rebac.authzen_evaluate(
            subject_id=claims.sub,
            action="editor",
            resource_type="document",
            resource_id=doc_id,
            trace=trace,
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    if not can_edit or not authzen_res.get("decision", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": "forbidden",
                "message": f"Read-only access: user:{claims.sub} is not an editor of document:{doc_id}.",
                "trace": trace.steps,
            },
        )

    updated = store.update_document(doc_id, body.title, body.content, claims.sub)
    return {"document": updated, "saved": True, "trace": trace.steps}


@app.post("/documents/{doc_id}/comments", status_code=status.HTTP_201_CREATED)
def add_comment(
    doc_id: str,
    body: CreateCommentRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Adds a review comment when the user holds both ReBAC `viewer` AND group RBAC comment permission."""
    trace = TraceRecorder()
    doc = store.get_document(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail={"error": "document_not_found"})

    try:
        can_view, _ = rebac.zanzibar_check(
            f"document:{doc_id}", "viewer", f"user:{claims.sub}", trace=trace
        )
        can_comment = rebac.rbac_permission_check(
            "papertrail.documents.comment", claims.sub, trace=trace
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    if not can_view:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "forbidden",
                "message": "You cannot comment on a document that you cannot view.",
                "trace": trace.steps,
            },
        )
    if not can_comment:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "forbidden",
                "message": (
                    "Commenting requires the RBAC permission `papertrail.documents.comment` "
                    f"(inherited by members of `{DESIGN_GROUP_SLUG}`)."
                ),
                "trace": trace.steps,
            },
        )

    email = str(claims.claims.get("email") or claims.sub)
    comment = store.add_comment(doc_id, claims.sub, email, body.body)
    return {"comment": comment, "trace": trace.steps}


@app.get("/documents/{doc_id}/explain")
def explain_document_access(
    doc_id: str,
    subject_id: Optional[str] = Query(default=None, description="LumoAuth user UUID to replay the check for."),
    relation: str = Query(default="viewer", pattern="^(viewer|editor|owner)$"),
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Replays Zanzibar check, AuthZEN evaluation, and Zanzibar expand for ANY chosen user."""
    trace = TraceRecorder()
    doc = store.get_document(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail={"error": "document_not_found"})

    target_user_id = (subject_id or claims.sub).strip()
    target_subject = f"user:{target_user_id}"

    try:
        allowed, check_detail = rebac.zanzibar_check(
            f"document:{doc_id}",
            relation,
            target_subject,
            trace=trace,
            title=f"Replay Zanzibar check: document:{doc_id}#{relation}@{target_subject}",
        )
        authzen_res = rebac.authzen_evaluate(
            subject_id=target_user_id,
            action=relation,
            resource_type="document",
            resource_id=doc_id,
            trace=trace,
        )
        tree, group_expansions = rebac.expand_with_usersets(
            f"document:{doc_id}", relation, trace=trace
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    paths = describe_paths_for_subject(tree, target_subject, group_expansions)
    return {
        "object": f"document:{doc_id}",
        "relation": relation,
        "subject": target_subject,
        "subjectId": target_user_id,
        "allowed": allowed,
        "zanzibarCheck": check_detail,
        "authzen": authzen_res,
        "tree": tree,
        "groupExpansions": group_expansions,
        "leafSubjects": collect_tree_subjects(tree),
        "paths": paths,
        "trace": trace.steps,
    }


@app.post("/authz/replay-matrix")
def replay_access_matrix(
    body: ReplayMatrixRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Replays one AuthZEN batch evaluation across all seeded personas plus the signed-in user."""
    trace = TraceRecorder()
    doc = store.get_document(body.document_id)
    if doc is None:
        raise HTTPException(status_code=404, detail={"error": "document_not_found"})

    subjects: List[Dict[str, str]] = [p for p in seeded_directory() if p["id"]]
    if all(s["id"] != claims.sub for s in subjects):
        subjects.insert(
            0,
            {
                "key": "caller",
                "name": str(claims.claims.get("name") or claims.claims.get("email") or "Signed-in user"),
                "role": "Current session",
                "id": claims.sub,
                "email": str(claims.claims.get("email") or ""),
            },
        )

    evaluations = [{"subject": {"type": "user", "id": person["id"]}} for person in subjects]
    try:
        results = rebac.authzen_evaluations(
            evaluations=evaluations,
            defaults={
                "action": {"name": body.relation},
                "resource": {"type": "document", "id": body.document_id},
            },
            trace=trace,
            title=f"Replay AuthZEN batch for document:{body.document_id}#{body.relation}",
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    rows = []
    for person, res in zip(subjects, results):
        rows.append(
            {
                **person,
                "decision": bool(res.get("decision", False)),
                "context": res.get("context"),
            }
        )

    return {
        "object": f"document:{body.document_id}",
        "relation": body.relation,
        "results": rows,
        "trace": trace.steps,
    }


@app.post("/shares", status_code=status.HTTP_201_CREATED)
def create_share(
    body: ShareRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Records a folder or document share and checks whether the Zanzibar tuple is active in LumoAuth."""
    trace = TraceRecorder()
    obj = f"{body.object_namespace}:{body.object_id}"
    try:
        is_owner, _ = rebac.zanzibar_check(
            obj,
            "owner",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Verify caller owns {obj} before sharing",
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    if not is_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": "forbidden",
                "message": f"Only an owner of {obj} can share it.",
                "trace": trace.steps,
            },
        )

    user_relation = body.user_relation.strip()
    if body.user_namespace == "group" and not user_relation:
        user_relation = "member"

    share_label = body.label.strip() or (
        f"{body.user_namespace}:{body.user_id}" + (f"#{user_relation}" if user_relation else "")
    )
    share = store.add_share(
        object_namespace=body.object_namespace,
        object_id=body.object_id,
        relation=body.relation,
        user_namespace=body.user_namespace,
        user_id=body.user_id.strip(),
        user_relation=user_relation,
        label=share_label,
        created_by=claims.sub,
    )

    tuple_spec = format_tuple_spec(
        object_namespace=body.object_namespace,
        object_id=body.object_id,
        relation=body.relation,
        user_namespace=body.user_namespace,
        user_id=body.user_id.strip(),
        user_relation=user_relation,
        portal_base=PORTAL_BASE,
    )

    try:
        already_active, _ = rebac.zanzibar_check(
            obj,
            body.relation,
            tuple_spec["subject"],
            trace=trace,
            title=f"Check whether tuple {tuple_spec['tuple']} is active in LumoAuth",
        )
    except Exception:
        already_active = False

    return {
        "share": share,
        "tuple": tuple_spec,
        "activeInLumoAuth": already_active,
        "portalSyncRequired": not already_active,
        "note": (
            "This relationship is already active in LumoAuth."
            if already_active
            else "LumoAuth writes relation tuples in the portal. Add this tuple at the portal link, then click Re-check."
        ),
        "trace": trace.steps,
    }


@app.delete("/shares/{share_id}")
def revoke_share(
    share_id: str,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Marks a share revoked and checks whether the tuple is still active in LumoAuth."""
    trace = TraceRecorder()
    existing = next((s for s in store.list_shares() if s["id"] == share_id), None)
    if existing is None:
        raise HTTPException(status_code=404, detail={"error": "share_not_found"})

    obj = f"{existing['object_namespace']}:{existing['object_id']}"
    try:
        is_owner, _ = rebac.zanzibar_check(
            obj,
            "owner",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Verify caller owns {obj} before revoking share",
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    if not is_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"error": "forbidden", "message": f"Only an owner of {obj} can revoke shares.", "trace": trace.steps},
        )

    updated = store.mark_share_revoked(share_id)
    tuple_spec = format_tuple_spec(
        object_namespace=existing["object_namespace"],
        object_id=existing["object_id"],
        relation=existing["relation"],
        user_namespace=existing["user_namespace"],
        user_id=existing["user_id"],
        user_relation=existing["user_relation"],
        portal_base=PORTAL_BASE,
    )

    try:
        still_active, _ = rebac.zanzibar_check(
            obj,
            existing["relation"],
            tuple_spec["subject"],
            trace=trace,
            title=f"Verify whether {tuple_spec['tuple']} is still present in LumoAuth",
        )
    except Exception:
        still_active = True

    return {
        "share": updated,
        "tuple": tuple_spec,
        "stillActiveInLumoAuth": still_active,
        "note": (
            "Delete this tuple in the LumoAuth portal Tuples tab, then reload to observe immediate denial."
            if still_active
            else "The tuple is already removed in LumoAuth; access is revoked."
        ),
        "trace": trace.steps,
    }


@app.post("/documents/{doc_id}/guest-invite")
def invite_guest_with_magic_link(
    doc_id: str,
    body: GuestInviteRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Sends a LumoAuth magic sign-in link pointing directly to the shared document."""
    trace = TraceRecorder()
    doc = store.get_document(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail={"error": "document_not_found"})

    try:
        is_owner, _ = rebac.zanzibar_check(
            f"document:{doc_id}",
            "owner",
            f"user:{claims.sub}",
            trace=trace,
            title=f"Verify caller owns document:{doc_id} before inviting a guest",
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    if not is_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"error": "forbidden", "message": "Only the document owner can invite external guests.", "trace": trace.steps},
        )

    return_to = f"{WEB_URL}/?doc={doc_id}&guest=1"
    try:
        magic_result = rebac.send_guest_magic_link(
            email=body.email.strip(), return_to=return_to, trace=trace
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    guest_uid = (body.guest_user_id or os.environ.get("GUEST_USER_ID", "")).strip()
    tuple_spec = (
        format_tuple_spec(
            object_namespace="document",
            object_id=doc_id,
            relation="viewer",
            user_namespace="user",
            user_id=guest_uid,
            portal_base=PORTAL_BASE,
        )
        if guest_uid
        else None
    )

    active_in_lumo = False
    if tuple_spec:
        try:
            active_in_lumo, _ = rebac.zanzibar_check(
                f"document:{doc_id}",
                "viewer",
                tuple_spec["subject"],
                trace=trace,
                title=f"Check whether guest already holds viewer on document:{doc_id}",
            )
        except Exception:
            active_in_lumo = False

    return {
        "sent": magic_result.get("status") == "sent",
        "email": body.email.strip(),
        "shareUrl": return_to,
        "tuple": tuple_spec,
        "activeInLumoAuth": active_in_lumo,
        "trace": trace.steps,
    }


if __name__ == "__main__":
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.environ.get("API_PORT", "8000")),
        reload=False,
    )

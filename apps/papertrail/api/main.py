"""Papertrail Documents API (FastAPI + lumoauth).

Every protected route verifies the incoming LumoAuth JWT access token locally
with `lumoauth.fastapi` / `lumoauth.verify` against the organization's JWKS,
then asks LumoAuth Zanzibar (`POST /api/v1/authz/zanzibar/check`) and OpenID
AuthZEN (`POST /api/v1/authz/v1/evaluation`) before returning or modifying any
folder or document. A caller who may not see an object gets the same 403 as for
an object that does not exist.

Run locally:
    uvicorn main:app --reload --port 8000
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx
import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from lumoauth.errors import LumoAuthApiError
from lumoauth.fastapi import AccessTokenClaims, require_access_token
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

# RBAC permissions that `npm run seed` creates.
CAN_COMMENT = "papertrail.documents.comment"
CAN_CREATE_FOLDERS = "papertrail.folders.create"

store = DocumentStore(os.environ.get("PAPERTRAIL_DB_PATH") or None)
rebac = RebacService(
    base_url=LUMOAUTH_URL,
    org_id=LUMOAUTH_ORG_ID,
    api_key=LUMOAUTH_API_KEY,
    client_id=LUMOAUTH_CLIENT_ID,
)

# The web app asks for tokens for this API with `signInWithRedirect({ resource })`
# (RFC 8707), so a token that was issued for another API is refused.
_token_dep = require_access_token(issuer=ISSUER, resource=API_AUDIENCE) if ISSUER else None


async def verify_token(request: Request) -> AccessTokenClaims:
    """Verifies the caller's LumoAuth `at+jwt` access token locally via JWKS."""
    if _token_dep is None or not LUMOAUTH_CLIENT_ID:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": "service_unconfigured",
                "error_description": "Set LUMOAUTH_ORG_ID, LUMOAUTH_API_KEY and LUMOAUTH_CLIENT_ID in .env first.",
            },
        )
    claims = await _token_dep(request)
    if claims.client_id != LUMOAUTH_CLIENT_ID:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": "invalid_token",
                "error_description": "This token was issued to another application.",
            },
            headers={"WWW-Authenticate": 'Bearer error="invalid_token"'},
        )
    return claims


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
        "email": claims.claims.get("email"),
        "name": claims.claims.get("name"),
    }


def forbidden(message: str, trace: TraceRecorder) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={"error": "forbidden", "message": message, "trace": trace.steps},
    )


def require_relation(
    obj: str, relation: str, claims: AccessTokenClaims, trace: TraceRecorder, message: str
) -> None:
    """Asks LumoAuth Zanzibar and the AuthZEN endpoint, and answers 403 unless both allow."""
    namespace, object_id = obj.split(":", 1)
    try:
        allowed, _ = rebac.zanzibar_check(
            obj,
            relation,
            f"user:{claims.sub}",
            trace=trace,
            title=f"Check Zanzibar {relation} relation on {obj}",
        )
        decision = rebac.authzen_evaluate(
            subject_id=claims.sub,
            action=relation,
            resource_type=namespace,
            resource_id=object_id,
            trace=trace,
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc
    if not allowed or decision.get("decision") is not True:
        raise forbidden(message, trace)


def open_document(
    doc_id: str, relation: str, claims: AccessTokenClaims, trace: TraceRecorder, message: str
) -> Dict[str, Any]:
    """Returns a document after the check. An unknown ID gets the same 403 as a private one."""
    require_relation(f"document:{doc_id}", relation, claims, trace, message)
    doc = store.get_document(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail={"error": "document_not_found"})
    return doc


def has_permission(permission: str, claims: AccessTokenClaims, trace: TraceRecorder) -> bool:
    try:
        return rebac.rbac_permission_check(permission, claims.sub, trace=trace)
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc


def require_team_member(claims: AccessTokenClaims, trace: TraceRecorder) -> None:
    """Only the team may see who else can open a document. Guests may not."""
    if not has_permission(CAN_COMMENT, claims, trace):
        raise forbidden("Only members of the team can see who has access.", trace)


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
    folder_id: str = Field(..., pattern=r"^[A-Za-z0-9_-]{1,64}$")
    title: str = Field(..., min_length=1, max_length=160)
    content: str = Field(default="", max_length=100_000)


class UpdateDocumentRequest(BaseModel):
    title: Optional[str] = Field(default=None, max_length=160)
    content: Optional[str] = Field(default=None, max_length=100_000)


class CreateCommentRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=1000)


class ShareRequest(BaseModel):
    object_namespace: str = Field(..., pattern="^(folder|document)$")
    object_id: str = Field(..., pattern=r"^[A-Za-z0-9_-]{1,64}$")
    relation: str = Field(..., pattern="^(viewer|editor)$")
    user_namespace: str = Field(..., pattern="^(user|group)$")
    # No ":" or "#": these characters would change the meaning of the tuple.
    user_id: str = Field(..., pattern=r"^[A-Za-z0-9_-]{1,64}$")


class GuestInviteRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)


class ReplayMatrixRequest(BaseModel):
    document_id: str = Field(..., pattern=r"^[A-Za-z0-9_-]{1,64}$")
    relation: str = Field(default="viewer", pattern="^(viewer|editor|owner)$")


# ── FastAPI App ────────────────────────────────────────────────────────

app = FastAPI(
    title="Papertrail Documents API",
    description="ReBAC document collaboration API powered by LumoAuth Zanzibar and AuthZEN.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[WEB_URL],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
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
    }


@app.get("/workspace")
def get_workspace(claims: AccessTokenClaims = Depends(verify_token)) -> Dict[str, Any]:
    """Lists folders and documents with live LumoAuth AuthZEN access decisions.

    LumoAuth Zanzibar has no list-objects endpoint, so Papertrail asks AuthZEN
    in a single boxcarred batch (`POST /api/v1/authz/v1/evaluations`) which
    folders and documents the signed-in user can view and edit. The answer
    holds only the objects that the user can view.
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

    can_create_folders = has_permission(CAN_CREATE_FOLDERS, claims, trace)

    idx = 0
    enriched_folders: List[Dict[str, Any]] = []
    for folder in folders:
        can_view = bool(decisions[idx].get("decision", False)) if idx < len(decisions) else False
        can_edit = bool(decisions[idx + 1].get("decision", False)) if idx + 1 < len(decisions) else False
        idx += 2
        if not can_view:
            continue
        enriched_folders.append(
            {
                **folder,
                "access": {"viewer": can_view, "editor": can_edit},
                "shares": store.list_shares("folder", folder["id"]) if can_edit else [],
            }
        )

    enriched_docs: List[Dict[str, Any]] = []
    for doc in documents:
        can_view = bool(decisions[idx].get("decision", False)) if idx < len(decisions) else False
        can_edit = bool(decisions[idx + 1].get("decision", False)) if idx + 1 < len(decisions) else False
        idx += 2
        if not can_view:
            continue
        enriched_docs.append(
            {
                "id": doc["id"],
                "folder_id": doc["folder_id"],
                "title": doc["title"],
                "updated_at": doc["updated_at"],
                "access": {"viewer": can_view, "editor": can_edit},
            }
        )

    return {
        "caller": caller_summary(claims),
        "canComment": can_comment,
        "canCreateFolders": can_create_folders,
        "folders": enriched_folders,
        "documents": enriched_docs,
        # Guests do not get the names and addresses of the team.
        "people": seeded_directory() if can_comment else [],
        "designGroupSlug": DESIGN_GROUP_SLUG,
        "trace": trace.steps,
    }


@app.post("/folders", status_code=status.HTTP_201_CREATED)
def create_folder(
    body: CreateFolderRequest,
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Creates a folder and returns the `owner` tuple to record in LumoAuth."""
    trace = TraceRecorder()
    if not has_permission(CAN_CREATE_FOLDERS, claims, trace):
        raise forbidden(f"Creating folders requires the permission `{CAN_CREATE_FOLDERS}`.", trace)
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
    require_relation(
        f"folder:{body.folder_id}",
        "editor",
        claims,
        trace,
        f"You need the editor or owner relation on folder:{body.folder_id} to add documents.",
    )
    folder = store.get_folder(body.folder_id)
    if folder is None:
        raise HTTPException(status_code=404, detail={"error": "folder_not_found"})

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
    doc = open_document(
        doc_id,
        "viewer",
        claims,
        trace,
        f"Access denied: user:{claims.sub} does not hold the viewer relation on document:{doc_id}.",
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
        "access": {"viewer": True, "editor": can_edit, "owner": can_own},
        "comments": store.list_comments(doc_id),
        "shares": store.list_shares("document", doc_id) if can_own else [],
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
    open_document(
        doc_id,
        "editor",
        claims,
        trace,
        f"Read-only access: user:{claims.sub} is not an editor of document:{doc_id}.",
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
    open_document(doc_id, "viewer", claims, trace, "You cannot comment on a document that you cannot view.")
    if not has_permission(CAN_COMMENT, claims, trace):
        raise forbidden(
            f"Commenting requires the RBAC permission `{CAN_COMMENT}` "
            f"(inherited by members of `{DESIGN_GROUP_SLUG}`).",
            trace,
        )

    email = str(claims.claims.get("email") or claims.sub)
    comment = store.add_comment(doc_id, claims.sub, email, body.body)
    return {"comment": comment, "trace": trace.steps}


@app.get("/documents/{doc_id}/explain")
def explain_document_access(
    doc_id: str,
    subject_id: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_-]{1,64}$", description="LumoAuth user UUID to replay the check for."),
    relation: str = Query(default="viewer", pattern="^(viewer|editor|owner)$"),
    claims: AccessTokenClaims = Depends(verify_token),
) -> Dict[str, Any]:
    """Replays check, AuthZEN evaluation, and expand for a chosen user.

    The answer names other people, so only team members who can open the document get it.
    """
    trace = TraceRecorder()
    open_document(doc_id, "viewer", claims, trace, "You cannot inspect a document that you cannot view.")
    require_team_member(claims, trace)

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
    open_document(
        body.document_id, "viewer", claims, trace, "You cannot inspect a document that you cannot view."
    )
    require_team_member(claims, trace)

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
    require_relation(obj, "owner", claims, trace, f"Only an owner of {obj} can share it.")

    if body.user_namespace == "group":
        user_relation = "member"
        share_label = f"Group {body.user_id} (#member)"
    else:
        user_relation = ""
        person = next((p for p in seeded_directory() if p["id"] == body.user_id), None)
        share_label = f"{person['name']} ({person['email']})" if person else f"user:{body.user_id}"
    share = store.add_share(
        object_namespace=body.object_namespace,
        object_id=body.object_id,
        relation=body.relation,
        user_namespace=body.user_namespace,
        user_id=body.user_id,
        user_relation=user_relation,
        label=share_label,
        created_by=claims.sub,
    )

    tuple_spec = format_tuple_spec(
        object_namespace=body.object_namespace,
        object_id=body.object_id,
        relation=body.relation,
        user_namespace=body.user_namespace,
        user_id=body.user_id,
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
    """Marks a share for removal. The entry goes away once LumoAuth no longer has the tuple."""
    trace = TraceRecorder()
    existing = next((s for s in store.list_shares() if s["id"] == share_id), None)
    if existing is None:
        raise HTTPException(status_code=404, detail={"error": "share_not_found"})

    obj = f"{existing['object_namespace']}:{existing['object_id']}"
    require_relation(obj, "owner", claims, trace, f"Only an owner of {obj} can revoke shares.")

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
    if not still_active:
        store.delete_share(share_id)

    return {
        "share": updated,
        "tuple": tuple_spec,
        "stillActiveInLumoAuth": still_active,
        "note": (
            "Delete this tuple in the LumoAuth portal (Relationships, Tuples), then check again."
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
    open_document(doc_id, "owner", claims, trace, "Only the document owner can invite external guests.")

    return_to = f"{WEB_URL}/?continue=1&doc={doc_id}"
    try:
        magic_result = rebac.send_guest_magic_link(
            email=body.email.strip(), return_to=return_to, trace=trace
        )
    except Exception as exc:
        raise _handle_lumo_error(exc, trace) from exc

    # The tuple needs the LumoAuth user ID. Papertrail knows the IDs of its own directory.
    address = body.email.strip().lower()
    guest_uid = next((p["id"] for p in seeded_directory() if p["email"].lower() == address), "")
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
        host="127.0.0.1",
        port=int(os.environ.get("API_PORT", "8000")),
        reload=False,
    )

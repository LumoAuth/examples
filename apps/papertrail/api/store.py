"""SQLite document, folder, comment, and share catalog for Papertrail.

Papertrail stores document content and folder hierarchy metadata locally, while
LumoAuth Zanzibar + AuthZEN remain the sole authority for access decisions.
"""

from __future__ import annotations

import os
import re
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "papertrail.db"


def _slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    slug = slug[:40] or "item"
    return f"{slug}-{uuid.uuid4().hex[:6]}"


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class DocumentStore:
    """Thread-safe SQLite store for folders, documents, comments, and tracked tuples."""

    def __init__(self, db_path: Optional[str] = None) -> None:
        resolved = Path(db_path) if db_path else DEFAULT_DB_PATH
        resolved.parent.mkdir(parents=True, exist_ok=True)
        self.db_path = resolved
        self._init_schema()
        self._seed_defaults()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS folders (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    owner_id TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY,
                    folder_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL DEFAULT '',
                    owner_id TEXT NOT NULL DEFAULT '',
                    updated_by TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(folder_id) REFERENCES folders(id)
                );

                CREATE TABLE IF NOT EXISTS comments (
                    id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    author_id TEXT NOT NULL,
                    author_email TEXT NOT NULL,
                    body TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(document_id) REFERENCES documents(id)
                );

                CREATE TABLE IF NOT EXISTS tracked_shares (
                    id TEXT PRIMARY KEY,
                    object_namespace TEXT NOT NULL,
                    object_id TEXT NOT NULL,
                    relation TEXT NOT NULL,
                    user_namespace TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    user_relation TEXT NOT NULL DEFAULT '',
                    label TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'active',
                    created_by TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                """
            )

    def _seed_defaults(self) -> None:
        author_id = os.environ.get("AUTHOR_USER_ID", "").strip()
        guest_id = os.environ.get("GUEST_USER_ID", "").strip()
        design_group = os.environ.get("DESIGN_GROUP_SLUG", "design-team").strip() or "design-team"
        now = _now_iso()

        default_folders = [
            (
                "design-specs",
                "Design Specs",
                "Shared with design-team so every teammate can read specifications inside.",
                author_id,
                now,
            ),
            (
                "launch-docs",
                "Q4 Launch",
                "Private launch planning folder owned by Maya Chen until shared.",
                author_id,
                now,
            ),
        ]

        default_documents = [
            (
                "design-tokens",
                "design-specs",
                "Design Tokens v3",
                (
                    "# Northwind Labs — Design Tokens v3\n\n"
                    "## Typography\n"
                    "- Display: Inter 600, tracking -0.02em\n"
                    "- Body: Inter 400, 15px / 1.6\n"
                    "- Monospace: JetBrains Mono 400, 13px\n\n"
                    "## Surface Palette\n"
                    "- Canvas: #F8FAFC\n"
                    "- Card: #FFFFFF (border #E2E8F0)\n"
                    "- Ink: #0F172A\n\n"
                    "## Why teammates can open this\n"
                    "This document inherits viewer access from `folder:design-specs`, "
                    "which is shared with `group:design-team#member`."
                ),
                author_id,
                author_id,
                now,
            ),
            (
                "brand-guidelines",
                "design-specs",
                "Brand Guidelines",
                (
                    "# Northwind Labs — Brand Guidelines\n\n"
                    "## Voice & Tone\n"
                    "Use clear, specific language. Prefer short sentences over jargon.\n\n"
                    "## External Partner Review\n"
                    "This document is also shared directly with outside partner Samira Reyes "
                    "(`document:brand-guidelines#viewer@user:<guest>`). She signs in through a "
                    "magic link and can view only this file, not the rest of Design Specs."
                ),
                author_id,
                author_id,
                now,
            ),
            (
                "q4-launch-plan",
                "launch-docs",
                "Q4 Launch Plan",
                (
                    "# Northwind Labs — Q4 Launch Plan\n\n"
                    "## Milestones\n"
                    "1. Freeze component tokens and audit contrast ratios.\n"
                    "2. Complete security review of relationship-based document sharing.\n"
                    "3. Share `folder:launch-docs` with `group:design-team#member` before press day.\n\n"
                    "## Access Status\n"
                    "Until Maya shares `folder:launch-docs`, only Maya Chen (owner) can open or edit this plan."
                ),
                author_id,
                author_id,
                now,
            ),
        ]

        with self._connect() as conn:
            for row in default_folders:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO folders (id, name, description, owner_id, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    row,
                )
            for row in default_documents:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO documents (id, folder_id, title, content, owner_id, updated_by, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    row,
                )

            existing_shares = conn.execute("SELECT COUNT(*) FROM tracked_shares").fetchone()[0]
            if existing_shares == 0:
                seed_shares = [
                    (
                        "share-design-specs-group",
                        "folder",
                        "design-specs",
                        "viewer",
                        "group",
                        design_group,
                        "member",
                        f"Design Team ({design_group}#member)",
                        "active",
                        author_id,
                        now,
                    ),
                ]
                if guest_id:
                    seed_shares.append(
                        (
                            "share-brand-guidelines-guest",
                            "document",
                            "brand-guidelines",
                            "viewer",
                            "user",
                            guest_id,
                            "",
                            "Samira Reyes (Guest)",
                            "active",
                            author_id,
                            now,
                        )
                    )
                for row in seed_shares:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO tracked_shares (
                            id, object_namespace, object_id, relation,
                            user_namespace, user_id, user_relation, label,
                            status, created_by, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        row,
                    )

    # ── Folders ────────────────────────────────────────────────────────

    def list_folders(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT id, name, description, owner_id, created_at FROM folders ORDER BY created_at ASC, name ASC"
            ).fetchall()
            return [dict(r) for r in rows]

    def get_folder(self, folder_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, name, description, owner_id, created_at FROM folders WHERE id = ?",
                (folder_id,),
            ).fetchone()
            return dict(row) if row else None

    def create_folder(self, name: str, description: str, owner_id: str) -> Dict[str, Any]:
        folder_id = _slugify(name)
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO folders (id, name, description, owner_id, created_at) VALUES (?, ?, ?, ?, ?)",
                (folder_id, name.strip(), description.strip(), owner_id, now),
            )
        return {
            "id": folder_id,
            "name": name.strip(),
            "description": description.strip(),
            "owner_id": owner_id,
            "created_at": now,
        }

    # ── Documents ──────────────────────────────────────────────────────

    def list_documents(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, folder_id, title, content, owner_id, updated_by, updated_at
                FROM documents
                ORDER BY folder_id ASC, title ASC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def get_document(self, doc_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, folder_id, title, content, owner_id, updated_by, updated_at
                FROM documents WHERE id = ?
                """,
                (doc_id,),
            ).fetchone()
            return dict(row) if row else None

    def create_document(
        self, folder_id: str, title: str, content: str, owner_id: str
    ) -> Dict[str, Any]:
        doc_id = _slugify(title)
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO documents (id, folder_id, title, content, owner_id, updated_by, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (doc_id, folder_id, title.strip(), content, owner_id, owner_id, now),
            )
        return {
            "id": doc_id,
            "folder_id": folder_id,
            "title": title.strip(),
            "content": content,
            "owner_id": owner_id,
            "updated_by": owner_id,
            "updated_at": now,
        }

    def update_document(
        self, doc_id: str, title: Optional[str], content: Optional[str], updated_by: str
    ) -> Optional[Dict[str, Any]]:
        existing = self.get_document(doc_id)
        if existing is None:
            return None
        new_title = title.strip() if isinstance(title, str) and title.strip() else existing["title"]
        new_content = content if isinstance(content, str) else existing["content"]
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE documents
                SET title = ?, content = ?, updated_by = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_title, new_content, updated_by, now, doc_id),
            )
        return self.get_document(doc_id)

    # ── Comments ───────────────────────────────────────────────────────

    def list_comments(self, doc_id: str) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, document_id, author_id, author_email, body, created_at
                FROM comments WHERE document_id = ?
                ORDER BY created_at ASC
                """,
                (doc_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def add_comment(
        self, doc_id: str, author_id: str, author_email: str, body: str
    ) -> Dict[str, Any]:
        comment_id = f"cmt-{uuid.uuid4().hex[:8]}"
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO comments (id, document_id, author_id, author_email, body, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (comment_id, doc_id, author_id, author_email, body.strip(), now),
            )
        return {
            "id": comment_id,
            "document_id": doc_id,
            "author_id": author_id,
            "author_email": author_email,
            "body": body.strip(),
            "created_at": now,
        }

    # ── Tracked Shares (Tuple Ledger) ──────────────────────────────────

    def list_shares(
        self, object_namespace: Optional[str] = None, object_id: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        query = (
            "SELECT id, object_namespace, object_id, relation, user_namespace, "
            "user_id, user_relation, label, status, created_by, created_at "
            "FROM tracked_shares"
        )
        params: List[Any] = []
        clauses: List[str] = []
        if object_namespace:
            clauses.append("object_namespace = ?")
            params.append(object_namespace)
        if object_id:
            clauses.append("object_id = ?")
            params.append(object_id)
        if clauses:
            query += " WHERE " + " AND ".join(clauses)
        query += " ORDER BY created_at DESC"
        with self._connect() as conn:
            rows = conn.execute(query, params).fetchall()
            return [dict(r) for r in rows]

    def add_share(
        self,
        *,
        object_namespace: str,
        object_id: str,
        relation: str,
        user_namespace: str,
        user_id: str,
        user_relation: str,
        label: str,
        created_by: str,
    ) -> Dict[str, Any]:
        with self._connect() as conn:
            existing = conn.execute(
                """
                SELECT id FROM tracked_shares
                WHERE object_namespace = ? AND object_id = ? AND relation = ?
                  AND user_namespace = ? AND user_id = ? AND user_relation = ?
                """,
                (object_namespace, object_id, relation, user_namespace, user_id, user_relation),
            ).fetchone()
            now = _now_iso()
            if existing:
                conn.execute(
                    "UPDATE tracked_shares SET status = 'active', label = ?, created_at = ? WHERE id = ?",
                    (label, now, existing["id"]),
                )
                share_id = existing["id"]
            else:
                share_id = f"shr-{uuid.uuid4().hex[:8]}"
                conn.execute(
                    """
                    INSERT INTO tracked_shares (
                        id, object_namespace, object_id, relation,
                        user_namespace, user_id, user_relation, label,
                        status, created_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
                    """,
                    (
                        share_id,
                        object_namespace,
                        object_id,
                        relation,
                        user_namespace,
                        user_id,
                        user_relation,
                        label,
                        created_by,
                        now,
                    ),
                )
            row = conn.execute("SELECT * FROM tracked_shares WHERE id = ?", (share_id,)).fetchone()
            return dict(row)

    def mark_share_revoked(self, share_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM tracked_shares WHERE id = ?", (share_id,)).fetchone()
            if row is None:
                return None
            conn.execute(
                "UPDATE tracked_shares SET status = 'pending_portal_revoke' WHERE id = ?",
                (share_id,),
            )
            updated = conn.execute("SELECT * FROM tracked_shares WHERE id = ?", (share_id,)).fetchone()
            return dict(updated)

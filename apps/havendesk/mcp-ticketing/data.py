"""Sample support tickets for Havendesk (fictional companies only)."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from typing import Any

from fastmcp.exceptions import ToolError

INITIAL_TICKETS: dict[str, dict[str, Any]] = {
    "HD-1042": {
        "id": "HD-1042",
        "subject": "Duplicate annual renewal charge on INV-8841",
        "customer_name": "Priya Patel",
        "customer_company": "Northwind Labs",
        "customer_email": "priya.patel@northwind-labs.example",
        "invoice_id": "INV-8841",
        "requested_refund_usd": 400.0,
        "priority": "high",
        "status": "open",
        "created_at": "2026-11-28T15:10:00Z",
        "messages": [
            {
                "id": "msg-1",
                "author": "Priya Patel (Northwind Labs)",
                "role": "customer",
                "created_at": "2026-11-28T15:10:00Z",
                "body": (
                    "Hi Havendesk team, our finance review spotted an extra $400 seat "
                    "add-on billed on invoice INV-8841 after we removed 8 staging seats "
                    "last month. Could you review the invoice and refund the $400 difference?"
                ),
            }
        ],
        "draft": None,
    },
    "HD-1043": {
        "id": "HD-1043",
        "subject": "Late fee waiver ($20) on INV-8829",
        "customer_name": "Devon Brooks",
        "customer_company": "Acme Instruments",
        "customer_email": "devon.brooks@acme.example",
        "invoice_id": "INV-8829",
        "requested_refund_usd": 20.0,
        "priority": "normal",
        "status": "open",
        "created_at": "2026-11-28T16:45:00Z",
        "messages": [
            {
                "id": "msg-2",
                "author": "Devon Brooks (Acme Instruments)",
                "role": "customer",
                "created_at": "2026-11-28T16:45:00Z",
                "body": (
                    "Our card expired on the 1st and triggered a $20 late fee on INV-8829. "
                    "We updated the card the same afternoon — could you credit the $20 back?"
                ),
            }
        ],
        "draft": None,
    },
    "HD-1044": {
        "id": "HD-1044",
        "subject": "Enterprise SSO add-on refund ($450) on INV-8855",
        "customer_name": "Hana Sato",
        "customer_company": "Globex Logistics",
        "customer_email": "hana.sato@globex.example",
        "invoice_id": "INV-8855",
        "requested_refund_usd": 450.0,
        "priority": "high",
        "status": "open",
        "created_at": "2026-11-29T08:15:00Z",
        "messages": [
            {
                "id": "msg-3",
                "author": "Hana Sato (Globex Logistics)",
                "role": "customer",
                "created_at": "2026-11-29T08:15:00Z",
                "body": (
                    "We accidentally enabled the Enterprise SSO add-on twice in our staging "
                    "workspace and were charged $450 on INV-8855. Can you refund that charge?"
                ),
            }
        ],
        "draft": None,
    },
    "HD-1045": {
        "id": "HD-1045",
        "subject": "Question about invoice PDF receipts",
        "customer_name": "Lucas Meyer",
        "customer_company": "Contoso Freight",
        "customer_email": "lucas.meyer@contoso.example",
        "invoice_id": "INV-8802",
        "requested_refund_usd": 0.0,
        "priority": "low",
        "status": "open",
        "created_at": "2026-11-29T09:05:00Z",
        "messages": [
            {
                "id": "msg-4",
                "author": "Lucas Meyer (Contoso Freight)",
                "role": "customer",
                "created_at": "2026-11-29T09:05:00Z",
                "body": (
                    "Where can our accounting team download monthly PDF receipts for "
                    "Contoso Freight? No refund needed, just the portal link."
                ),
            }
        ],
        "draft": None,
    },
}


class TicketStore:
    """In-memory ticket repository for the Havendesk Ticketing MCP server."""

    def __init__(self) -> None:
        self._tickets: dict[str, dict[str, Any]] = deepcopy(INITIAL_TICKETS)

    def list(self, status: str | None = None) -> list[dict[str, Any]]:
        rows = list(self._tickets.values())
        if status:
            rows = [t for t in rows if t["status"] == status]
        return [
            {
                "id": t["id"],
                "subject": t["subject"],
                "customer_name": t["customer_name"],
                "customer_company": t["customer_company"],
                "customer_email": t["customer_email"],
                "invoice_id": t["invoice_id"],
                "requested_refund_usd": t["requested_refund_usd"],
                "priority": t["priority"],
                "status": t["status"],
                "has_draft": t["draft"] is not None,
            }
            for t in rows
        ]

    def get(self, ticket_id: str) -> dict[str, Any]:
        ticket = self._tickets.get(ticket_id)
        if ticket is None:
            raise ToolError(f"Unknown ticket ID: {ticket_id}")
        return deepcopy(ticket)

    def save_draft(self, ticket_id: str, body: str, attribution: dict[str, Any]) -> dict[str, Any]:
        ticket = self._tickets.get(ticket_id)
        if ticket is None:
            raise ToolError(f"Unknown ticket ID: {ticket_id}")
        draft = {
            "body": body.strip(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "attribution": attribution,
        }
        ticket["draft"] = draft
        return {"ticket_id": ticket_id, "draft": draft}

    def post_reply(self, ticket_id: str, body: str, attribution: dict[str, Any]) -> dict[str, Any]:
        ticket = self._tickets.get(ticket_id)
        if ticket is None:
            raise ToolError(f"Unknown ticket ID: {ticket_id}")
        message = {
            "id": f"msg-{len(ticket['messages']) + 1}",
            "author": attribution.get("label", "Havendesk Support"),
            "role": "agent",
            "created_at": datetime.now(timezone.utc).isoformat(),
            "body": body.strip(),
            "attribution": attribution,
        }
        ticket["messages"].append(message)
        ticket["draft"] = None
        ticket["status"] = "replied"
        return {"ticket_id": ticket_id, "status": ticket["status"], "message": message}

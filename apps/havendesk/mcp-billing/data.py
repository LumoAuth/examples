"""Sample customer billing records for Havendesk (fictional companies only)."""

from __future__ import annotations

import hashlib
from copy import deepcopy
from datetime import datetime, timezone
from typing import Any

from fastmcp.exceptions import ToolError

INITIAL_INVOICES: dict[str, dict[str, Any]] = {
    "INV-8841": {
        "id": "INV-8841",
        "customer_company": "Northwind Labs",
        "customer_email": "priya.patel@northwind-labs.example",
        "plan": "Annual Team (25 seats + 8 staging seats)",
        "amount_usd": 2400.0,
        "refunded_usd": 0.0,
        "status": "paid",
        "issued_at": "2026-11-01",
        "refunds": [],
    },
    "INV-8829": {
        "id": "INV-8829",
        "customer_company": "Acme Instruments",
        "customer_email": "devon.brooks@acme.example",
        "plan": "Monthly Growth + late fee",
        "amount_usd": 149.0,
        "refunded_usd": 0.0,
        "status": "paid",
        "issued_at": "2026-11-03",
        "refunds": [],
    },
    "INV-8855": {
        "id": "INV-8855",
        "customer_company": "Globex Logistics",
        "customer_email": "hana.sato@globex.example",
        "plan": "Enterprise SSO add-on (duplicate)",
        "amount_usd": 900.0,
        "refunded_usd": 0.0,
        "status": "paid",
        "issued_at": "2026-11-18",
        "refunds": [],
    },
    "INV-8802": {
        "id": "INV-8802",
        "customer_company": "Contoso Freight",
        "customer_email": "lucas.meyer@contoso.example",
        "plan": "Monthly Starter",
        "amount_usd": 79.0,
        "refunded_usd": 0.0,
        "status": "paid",
        "issued_at": "2026-11-01",
        "refunds": [],
    },
}


class BillingStore:
    """In-memory invoice and refund ledger for the Havendesk Billing MCP server."""

    def __init__(self) -> None:
        self._invoices: dict[str, dict[str, Any]] = deepcopy(INITIAL_INVOICES)
        self._used_approvals: set[str] = set()

    def history_for(self, customer_email: str) -> list[dict[str, Any]]:
        target = customer_email.strip().lower()
        return [
            deepcopy(inv)
            for inv in self._invoices.values()
            if inv["customer_email"].lower() == target
        ]

    def get_invoice(self, invoice_id: str) -> dict[str, Any]:
        invoice = self._invoices.get(invoice_id)
        if invoice is None:
            raise ToolError(f"Unknown invoice ID: {invoice_id}")
        return invoice

    def check_refund(self, invoice_id: str, amount_usd: float) -> float:
        """Raise when the refund is impossible. Return what was refunded before."""
        invoice = self.get_invoice(invoice_id)
        remaining = round(invoice["amount_usd"] - invoice["refunded_usd"], 2)
        if amount_usd <= 0 or round(amount_usd, 2) != amount_usd:
            raise ToolError("The refund amount must be above zero, in whole cents.")
        if amount_usd > remaining:
            raise ToolError(
                f"A refund of ${amount_usd:.2f} is more than the ${remaining:.2f} that is left on {invoice_id}."
            )
        return invoice["refunded_usd"]

    def use_approval(self, approval_token: str) -> None:
        """One approval pays out once, also while its token is still valid."""
        fingerprint = hashlib.sha256(approval_token.encode()).hexdigest()
        if fingerprint in self._used_approvals:
            raise ToolError("This approval was already used.")
        self._used_approvals.add(fingerprint)

    def record_refund(
        self,
        invoice_id: str,
        amount_usd: float,
        reason: str,
        requested_by: str,
        approval_mode: str,
        attribution: dict[str, Any],
    ) -> dict[str, Any]:
        invoice = self.get_invoice(invoice_id)
        entry = {
            "refund_id": f"ref_{invoice_id.lower().replace('-', '_')}_{len(invoice['refunds']) + 1}",
            "invoice_id": invoice_id,
            "amount_usd": round(amount_usd, 2),
            "reason": reason.strip(),
            "requested_by": requested_by,
            "approval_mode": approval_mode,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "attribution": attribution,
        }
        invoice["refunds"].append(entry)
        invoice["refunded_usd"] = round(invoice["refunded_usd"] + amount_usd, 2)
        invoice["status"] = (
            "refunded" if invoice["refunded_usd"] >= invoice["amount_usd"] else "partially_refunded"
        )
        return {
            "refund": entry,
            "invoice_status": invoice["status"],
            "total_refunded_usd": invoice["refunded_usd"],
        }

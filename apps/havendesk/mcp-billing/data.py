"""Sample customer billing records for Havendesk (fictional companies only)."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from typing import Any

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
            raise ValueError(f"Unknown invoice ID: {invoice_id}")
        return invoice

    def record_refund(
        self,
        invoice_id: str,
        amount_usd: float,
        reason: str,
        approval_mode: str,
        attribution: dict[str, Any],
    ) -> dict[str, Any]:
        invoice = self.get_invoice(invoice_id)
        remaining = round(invoice["amount_usd"] - invoice["refunded_usd"], 2)
        if amount_usd <= 0:
            raise ValueError("Refund amount must be greater than zero.")
        if amount_usd > remaining:
            raise ValueError(
                f"Refund ${amount_usd:.2f} exceeds remaining refundable balance ${remaining:.2f} on {invoice_id}."
            )

        entry = {
            "refund_id": f"ref_{invoice_id.lower().replace('-', '_')}_{len(invoice['refunds']) + 1}",
            "invoice_id": invoice_id,
            "amount_usd": round(amount_usd, 2),
            "reason": reason.strip(),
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

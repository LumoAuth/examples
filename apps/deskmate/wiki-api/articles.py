"""Internal Northwind Labs wiki policy articles served by the Organization B Wiki API."""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from typing import List, Optional


@dataclass(frozen=True)
class Article:
    slug: str
    title: str
    category: str
    owner: str
    updated_at: str
    summary: str
    highlights: tuple[str, ...]
    body: str
    keywords: tuple[str, ...]

    def to_dict(self) -> dict[str, object]:
        data = asdict(self)
        data["highlights"] = list(self.highlights)
        data.pop("keywords", None)
        return data


ARTICLES: tuple[Article, ...] = (
    Article(
        slug="travel-policy",
        title="Corporate Travel Policy",
        category="Operations",
        owner="Northwind Finance & Workplace",
        updated_at="2026-09-14",
        summary=(
            "Employees book economy flights at least 14 days before departure through the "
            "company portal. Business class is permitted for flights longer than 7 hours."
        ),
        highlights=(
            "Flights: economy standard; business class allowed on single legs over 7 hours.",
            "Lodging cap: $260/night in standard cities and $360/night in tier-1 hubs.",
            "Meals per diem: up to $95/day with itemized receipts for charges above $25.",
            "Pre-approval: manager approval required when total trip cost exceeds $2,500.",
            "Reimbursement: submit receipts within 14 days of returning.",
        ),
        body=(
            "Northwind Labs reimburses reasonable business travel booked through the approved "
            "travel desk. Domestic flights should be booked at least 14 days in advance in "
            "economy class; international legs exceeding 7 hours qualify for business class. "
            "Hotel rates are capped at $260 per night ($360 in London, New York, San Francisco, "
            "or Tokyo). Daily meals are reimbursed up to $95 per day with itemized receipts for "
            "any purchase over $25. Any trip expected to exceed $2,500 needs written manager "
            "pre-approval before ticketing, and expense reports must be filed within 14 days."
        ),
        keywords=(
            "travel",
            "flight",
            "flights",
            "hotel",
            "lodging",
            "meal",
            "meals",
            "per diem",
            "reimbursement",
            "trip",
            "airline",
            "policy",
        ),
    ),
    Article(
        slug="security-handbook",
        title="Endpoint Security Handbook",
        category="Security",
        owner="Northwind Security Engineering",
        updated_at="2026-10-02",
        summary=(
            "All Northwind Labs laptops require full-disk encryption, a 5-minute idle lock, "
            "and hardware passkeys for production access."
        ),
        highlights=(
            "Encryption: FileVault or BitLocker must stay enabled with escrow keys in MDM.",
            "Authentication: phishing-resistant passkeys are mandatory for production systems.",
            "Screen lock: devices must lock automatically after 5 minutes of inactivity.",
            "Lost hardware: report missing laptops or phones to #sec-help within 2 hours.",
        ),
        body=(
            "Every company-issued laptop must run managed full-disk encryption (FileVault on "
            "macOS, BitLocker on Windows, or LUKS on Linux) with recovery keys escrowed to MDM. "
            "Screen lock timeout may not exceed 5 minutes. Production consoles and source "
            "repositories require phishing-resistant passkeys enrolled in Organization A. "
            "Report any lost or stolen device to Security Engineering within 2 hours so active "
            "sessions and tokens can be revoked immediately."
        ),
        keywords=(
            "security",
            "laptop",
            "laptops",
            "endpoint",
            "encryption",
            "passkey",
            "passkeys",
            "handbook",
            "mdm",
            "device",
            "lost",
        ),
    ),
    Article(
        slug="expense-approvals",
        title="Expense and Procurement Approvals",
        category="Finance",
        owner="Northwind Finance Operations",
        updated_at="2026-08-21",
        summary=(
            "Purchases under $250 auto-approve with a receipt. Spend from $250 to $2,500 "
            "needs manager approval, and spend above $2,500 needs finance controller sign-off."
        ),
        highlights=(
            "Under $250: auto-approved when categorized with an itemized receipt.",
            "$250 to $2,500: direct manager approval required within 5 business days.",
            "Above $2,500: Finance Controller sign-off and a vendor security review.",
            "Software subscriptions: must be provisioned under corporate SSO, never personal cards.",
        ),
        body=(
            "Northwind Labs applies tiered approval thresholds to keep day-to-day purchasing "
            "fast while protecting company budgets. Expenses under $250 are approved "
            "automatically once an itemized receipt is attached. Purchases between $250 and "
            "$2,500 require direct manager approval. Any single invoice or annual contract "
            "exceeding $2,500 requires Finance Controller approval and, for SaaS vendors, "
            "enterprise SSO integration managed through Northwind identity services."
        ),
        keywords=(
            "expense",
            "expenses",
            "procurement",
            "approval",
            "approvals",
            "budget",
            "purchase",
            "invoice",
            "vendor",
            "finance",
            "receipt",
        ),
    ),
    Article(
        slug="remote-work",
        title="Hybrid and Remote Work Guidelines",
        category="People",
        owner="Northwind People Operations",
        updated_at="2026-07-11",
        summary=(
            "Teams share core collaboration hours from 10:00 to 15:00 local time, receive a "
            "$1,200 home office stipend, and may work internationally up to 30 days per year."
        ),
        highlights=(
            "Core hours: 10:00 to 15:00 in your team's primary time zone.",
            "Home office stipend: $1,200 upon joining, refreshed by $400 every two years.",
            "Temporary international work: up to 30 calendar days per year with People Ops notice.",
        ),
        body=(
            "Northwind Labs operates a hybrid-first workplace. Full-time employees maintain "
            "core collaboration hours between 10:00 and 15:00 in their team's home time zone. "
            "New hires receive a $1,200 ergonomic home office stipend during their first 90 "
            "days. Employees may work temporarily from another country for up to 30 calendar "
            "days per year after notifying People Operations at least 10 business days ahead."
        ),
        keywords=(
            "remote",
            "hybrid",
            "home",
            "office",
            "stipend",
            "hours",
            "international",
            "work",
            "guidelines",
        ),
    ),
    Article(
        slug="incident-response",
        title="Security Incident Response Runbook",
        category="Security",
        owner="Northwind Incident Command",
        updated_at="2026-10-19",
        summary=(
            "Severity 1 incidents must be acknowledged within 15 minutes in #inc-response, "
            "with a blameless post-incident review published within 5 business days."
        ),
        highlights=(
            "Severity 1 SLA: acknowledge within 15 minutes; update stakeholders every 30 minutes.",
            "Severity 2 SLA: acknowledge within 1 hour; mitigate within 1 business day.",
            "Coordination: declare in #inc-response and assign an Incident Commander.",
            "Follow-up: publish a blameless post-incident review within 5 business days.",
        ),
        body=(
            "When a suspected security or availability incident occurs, any employee can page "
            "the on-call Incident Commander and open a thread in #inc-response. Severity 1 "
            "incidents (active unauthorized access or production outage) require acknowledgement "
            "within 15 minutes and status updates every 30 minutes until contained. Every "
            "Severity 1 or Severity 2 incident concludes with a blameless post-incident review "
            "published to the internal wiki within 5 business days."
        ),
        keywords=(
            "incident",
            "response",
            "runbook",
            "severity",
            "sla",
            "outage",
            "pager",
            "postmortem",
            "on-call",
        ),
    ),
)

_TOKEN_RE = re.compile(r"[a-z0-9]+")

# Words of a question that say nothing about its subject.
_STOP_WORDS = frozenset(
    "about an and are at did do does for from how in is it me my need of on or our say "
    "tell that the there they to was we what when which who why wiki with you your".split()
)


def get_article(slug: str) -> Optional[Article]:
    for article in ARTICLES:
        if article.slug == slug:
            return article
    return None


def search_articles(query: str) -> List[Article]:
    """Ranks wiki articles by keyword, title, and body relevance."""
    cleaned = query.strip().lower()
    if not cleaned:
        return list(ARTICLES)

    terms = [t for t in _TOKEN_RE.findall(cleaned) if len(t) >= 2 and t not in _STOP_WORDS]
    if not terms:
        return list(ARTICLES)

    scored: list[tuple[int, Article]] = []
    for article in ARTICLES:
        score = 0
        title_lower = article.title.lower()
        body_lower = f"{article.summary} {article.body}".lower()
        keyword_set = set(article.keywords)

        if cleaned in title_lower:
            score += 10
        for term in terms:
            if term in keyword_set:
                score += 5
            if term in title_lower:
                score += 4
            if term in body_lower:
                score += 1

        if score > 0:
            scored.append((score, article))

    scored.sort(key=lambda pair: (-pair[0], pair[1].title))
    return [article for _, article in scored]

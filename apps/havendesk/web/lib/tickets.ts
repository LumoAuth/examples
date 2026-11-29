/**
 * Initial Havendesk ticket queue displayed in the dashboard before live MCP
 * triage runs. Mirrors `mcp-ticketing/data.py` with fictional companies only.
 */

export interface TicketMessage {
  id: string;
  author: string;
  role: 'customer' | 'agent';
  created_at: string;
  body: string;
  attribution?: {
    label?: string;
    subject?: string;
    actor?: string;
    trace_id?: string | null;
  };
}

export interface TicketDraft {
  body: string;
  updated_at: string;
  attribution?: {
    label?: string;
    subject?: string;
    actor?: string;
    trace_id?: string | null;
  };
}

export interface TicketRecord {
  id: string;
  subject: string;
  customer_name: string;
  customer_company: string;
  customer_email: string;
  invoice_id: string;
  requested_refund_usd: number;
  priority: 'high' | 'normal' | 'low';
  status: 'open' | 'replied';
  created_at: string;
  messages: TicketMessage[];
  draft: TicketDraft | null;
}

export interface InvoiceRecord {
  id: string;
  customer_company: string;
  customer_email: string;
  plan: string;
  amount_usd: number;
  refunded_usd: number;
  status: string;
  issued_at: string;
}

export const INITIAL_TICKETS: TicketRecord[] = [
  {
    id: 'HD-1042',
    subject: 'Duplicate annual renewal charge on INV-8841',
    customer_name: 'Priya Patel',
    customer_company: 'Northwind Labs',
    customer_email: 'priya.patel@northwind-labs.example',
    invoice_id: 'INV-8841',
    requested_refund_usd: 400,
    priority: 'high',
    status: 'open',
    created_at: '2026-11-28T15:10:00Z',
    messages: [
      {
        id: 'msg-1',
        author: 'Priya Patel (Northwind Labs)',
        role: 'customer',
        created_at: '2026-11-28T15:10:00Z',
        body: 'Hi Havendesk team, our finance review spotted an extra $400 seat add-on billed on invoice INV-8841 after we removed 8 staging seats last month. Could you review the invoice and refund the $400 difference?',
      },
    ],
    draft: null,
  },
  {
    id: 'HD-1043',
    subject: 'Late fee waiver ($20) on INV-8829',
    customer_name: 'Devon Brooks',
    customer_company: 'Acme Instruments',
    customer_email: 'devon.brooks@acme.example',
    invoice_id: 'INV-8829',
    requested_refund_usd: 20,
    priority: 'normal',
    status: 'open',
    created_at: '2026-11-28T16:45:00Z',
    messages: [
      {
        id: 'msg-2',
        author: 'Devon Brooks (Acme Instruments)',
        role: 'customer',
        created_at: '2026-11-28T16:45:00Z',
        body: 'Our card expired on the 1st and triggered a $20 late fee on INV-8829. We updated the card the same afternoon — could you credit the $20 back?',
      },
    ],
    draft: null,
  },
  {
    id: 'HD-1044',
    subject: 'Enterprise SSO add-on refund ($450) on INV-8855',
    customer_name: 'Hana Sato',
    customer_company: 'Globex Logistics',
    customer_email: 'hana.sato@globex.example',
    invoice_id: 'INV-8855',
    requested_refund_usd: 450,
    priority: 'high',
    status: 'open',
    created_at: '2026-11-29T08:15:00Z',
    messages: [
      {
        id: 'msg-3',
        author: 'Hana Sato (Globex Logistics)',
        role: 'customer',
        created_at: '2026-11-29T08:15:00Z',
        body: 'We accidentally enabled the Enterprise SSO add-on twice in our staging workspace and were charged $450 on INV-8855. Can you refund that charge?',
      },
    ],
    draft: null,
  },
  {
    id: 'HD-1045',
    subject: 'Question about invoice PDF receipts',
    customer_name: 'Lucas Meyer',
    customer_company: 'Contoso Freight',
    customer_email: 'lucas.meyer@contoso.example',
    invoice_id: 'INV-8802',
    requested_refund_usd: 0,
    priority: 'low',
    status: 'open',
    created_at: '2026-11-29T09:05:00Z',
    messages: [
      {
        id: 'msg-4',
        author: 'Lucas Meyer (Contoso Freight)',
        role: 'customer',
        created_at: '2026-11-29T09:05:00Z',
        body: 'Where can our accounting team download monthly PDF receipts for Contoso Freight? No refund needed, just the portal link.',
      },
    ],
    draft: null,
  },
];

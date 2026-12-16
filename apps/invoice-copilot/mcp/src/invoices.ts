// Fictional Northwind Labs invoice ledger used by the Invoices MCP server.

export type InvoiceStatus = 'open' | 'paid' | 'refunded';

export interface RefundRecord {
  refundId: string;
  refundedAt: string;
  refundedBy: string;
  authorizationMethod: 'jit_approval' | 'invoices_refund_scope';
  reason: string;
  /** The LumoAuth task of the approval. Search the audit log for it. */
  taskId?: string;
}

export interface Invoice {
  id: string;
  customer: string;
  customerEmail: string;
  amountUsd: number;
  currency: 'USD';
  status: InvoiceStatus;
  issuedAt: string;
  note: string;
  refund?: RefundRecord;
}

const INITIAL_INVOICES: Invoice[] = [
  {
    id: 'INV-88231',
    customer: 'Acme',
    customerEmail: 'billing@acme.example.com',
    amountUsd: 120,
    currency: 'USD',
    status: 'paid',
    issuedAt: '2026-11-18',
    note: 'Duplicate card charge reported in support ticket #4429.',
  },
  {
    id: 'INV-88232',
    customer: 'Globex',
    customerEmail: 'ap@globex.example.com',
    amountUsd: 64,
    currency: 'USD',
    status: 'paid',
    issuedAt: '2026-11-21',
    note: 'Monthly platform usage invoice.',
  },
  {
    id: 'INV-88240',
    customer: 'Contoso',
    customerEmail: 'finance@contoso.example.com',
    amountUsd: 900,
    currency: 'USD',
    status: 'open',
    issuedAt: '2026-11-25',
    note: 'Quarterly enterprise seats renewal.',
  },
];

export class InvoiceStore {
  private readonly records = new Map<string, Invoice>();

  constructor(seed: Invoice[] = INITIAL_INVOICES) {
    for (const invoice of seed) {
      this.records.set(invoice.id, structuredClone(invoice));
    }
  }

  list(status?: InvoiceStatus): Invoice[] {
    const all = Array.from(this.records.values());
    return status ? all.filter((inv) => inv.status === status) : all;
  }

  get(invoiceId: string): Invoice | undefined {
    return this.records.get(invoiceId);
  }

  refund(
    invoiceId: string,
    params: {
      refundedBy: string;
      authorizationMethod: 'jit_approval' | 'invoices_refund_scope';
      reason?: string;
      taskId?: string;
    },
  ): { ok: true; invoice: Invoice } | { ok: false; code: 'not_found' | 'not_paid' | 'already_refunded'; message: string } {
    const invoice = this.records.get(invoiceId);
    if (!invoice) {
      return { ok: false, code: 'not_found', message: `Invoice ${invoiceId} was not found.` };
    }
    if (invoice.status === 'refunded') {
      return {
        ok: false,
        code: 'already_refunded',
        message: `Invoice ${invoiceId} was already refunded (${invoice.refund?.refundId ?? 'prior refund'}).`,
      };
    }
    if (invoice.status !== 'paid') {
      return {
        ok: false,
        code: 'not_paid',
        message: `Invoice ${invoiceId} has status "${invoice.status}" and cannot be refunded.`,
      };
    }

    const record: RefundRecord = {
      refundId: `ref_${invoiceId.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36)}`,
      refundedAt: new Date().toISOString(),
      refundedBy: params.refundedBy,
      authorizationMethod: params.authorizationMethod,
      reason: params.reason?.trim() || 'Approved customer refund.',
      ...(params.taskId ? { taskId: params.taskId } : {}),
    };

    invoice.status = 'refunded';
    invoice.refund = record;
    return { ok: true, invoice };
  }
}

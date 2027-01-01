import 'server-only';
import { guardTools, type ToolDecision } from '@lumoauth/agent/guard/ai-sdk';
import type { TokenFacts } from '../acting-for';
import { guard } from '../lumoauth';
import { deleteCustomerRecords, deleteCustomerRecordsLabel } from './delete-customer-records';
import { listInvoices, listInvoicesLabel } from './list-invoices';
import { refundInvoice, refundInvoiceLabel } from './refund-invoice';

const labels = {
  list_invoices: listInvoicesLabel,
  delete_customer_records: deleteCustomerRecordsLabel,
  refund_invoice: refundInvoiceLabel,
};

/**
 * The tools of the agent for one user, by the name that the model calls. No
 * tool takes a user as an argument: the user comes from the agent's token for
 * that user, so the model cannot name another one. `subject_origin.sub` is
 * the ID of the user at your identity provider, and the sample data uses it.
 */
export function toolsFor(facts: TokenFacts) {
  const user = facts.subject_origin.sub;
  return {
    list_invoices: listInvoices(user),
    delete_customer_records: deleteCustomerRecords(user),
    refund_invoice: refundInvoice(user),
  };
}

/**
 * The same tools, each behind the Guard. Give these to the AI SDK, never the
 * plain ones: the Guard asks LumoAuth before a tool runs, and `onDecision`
 * gets every answer, so that the page can show it.
 */
export function guardedToolsFor(facts: TokenFacts, onDecision: (decision: ToolDecision) => void) {
  return guardTools(toolsFor(facts), { guard, labels, onDecision });
}

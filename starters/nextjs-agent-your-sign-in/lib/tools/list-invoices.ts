import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import { invoices } from './data';

/** Reads data. The agent holds `invoices:read`, so LumoAuth allows the call. */
export const listInvoices = (user: string) =>
  tool({
    description: 'List the invoices of the signed-in user.',
    inputSchema: z.object({}),
    execute: async () => invoices.filter((invoice) => invoice.user === user),
  });

/** The capability that the agent needs for the tool, and how much the tool can do. */
export const listInvoicesLabel = { capability: 'invoices:read', risk: 'read' } as const;

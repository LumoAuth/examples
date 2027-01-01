import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import { invoices } from './data';

/**
 * Deletes data. The agent does not hold `customers:delete`, and the Guard
 * blocks a deleting call that is not granted. So this function does not run
 * until somebody grants the capability to the agent in LumoAuth.
 */
export const deleteCustomerRecords = (user: string) =>
  tool({
    description: 'Delete every invoice of the signed-in user. This cannot be undone.',
    inputSchema: z.object({}),
    execute: async () => {
      const before = invoices.length;
      for (let i = invoices.length - 1; i >= 0; i--) {
        if (invoices[i].user === user) invoices.splice(i, 1);
      }
      return { invoicesDeleted: before - invoices.length };
    },
  });

export const deleteCustomerRecordsLabel = { capability: 'customers:delete', risk: 'destructive' } as const;

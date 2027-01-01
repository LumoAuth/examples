import 'server-only';

// Sample data in the memory of the server, in place of your billing system.
// A restart of the server brings it back. `user` is the ID of the user at
// your identity provider: the `sub` of its tokens.

export interface Invoice {
  id: string;
  user: string;
  amount: number;
  currency: string;
  status: 'paid' | 'refunded';
}

export const invoices: Invoice[] = [
  { id: 'inv_1001', user: 'user_ada', amount: 120, currency: 'USD', status: 'paid' },
  { id: 'inv_1002', user: 'user_ada', amount: 40, currency: 'USD', status: 'paid' },
  { id: 'inv_2001', user: 'user_ben', amount: 310, currency: 'USD', status: 'paid' },
];

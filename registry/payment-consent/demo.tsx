import * as React from 'react';

import { PaymentConsent, type PaymentConsentState, type PaymentData } from '@/components/payment-consent';

const payment: PaymentData = {
  reference: 'PAY-2093',
  payee: 'Fabrikam Supplies',
  amount: 1250,
  currency: 'USD',
  fromAccount: 'Operating account •••• 4417',
  purpose: 'Invoice INV-2093',
  date: '2026-11-30',
};

export default function Demo() {
  const [state, setState] = React.useState<PaymentConsentState>('review');
  return (
    <PaymentConsent
      payment={payment}
      state={state}
      onCancel={() => setState('declined')}
      onContinue={async () => {
        await new Promise((resolve) => setTimeout(resolve, 700));
        setState(state === 'review' ? 'approved' : 'review');
      }}
      key={state}
    />
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <PaymentConsent payment={payment} state="approved" />
      <PaymentConsent payment={payment} state="declined" onContinue={() => {}} />
      <PaymentConsent payment={payment} state="refused" onContinue={() => {}} />
      <PaymentConsent payment={payment} state="refused" reason="This payment was sent before. No money was sent again." />
    </div>
  );
}

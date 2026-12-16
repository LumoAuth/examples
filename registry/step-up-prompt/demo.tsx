import * as React from 'react';

import { StepUpPrompt, fromMfaChallenge, type StepUpChallenge } from '@/components/step-up-prompt';

// The answer of `POST /mfa/challenges`. The default method is the authenticator app.
const answer = {
  id: '01a27dc2-64f1-7a3b-9c02-5e1f0b7d4a11',
  purpose: 'step_up',
  status: 'issued',
  authenticator: { id: 'totp:57', type: 'totp', display_name: 'Authenticator app' },
  alternatives: [
    { id: 'email_otp:58', type: 'email_otp', display_name: 'Email m•••@example.com', tier: 4 },
    { id: 'recovery_code:59', type: 'recovery_code', display_name: 'Recovery codes', tier: 5 },
  ],
  attempts_remaining: 5,
  delivery: 'code_expected',
};

const wait = () => new Promise((resolve) => setTimeout(resolve, 600));

export default function Demo() {
  const [challenge, setChallenge] = React.useState<StepUpChallenge>(() => fromMfaChallenge(answer));
  const restart = async (methodId?: string) => {
    await wait();
    const all = [answer.authenticator, ...answer.alternatives];
    const next = all.find((m) => m.id === methodId) ?? answer.authenticator;
    setChallenge((old) => ({
      ...fromMfaChallenge({ ...answer, authenticator: next, alternatives: all.filter((m) => m !== next) }),
      id: `${old.id}-next`,
    }));
  };
  return (
    <div className="grid w-full grid-cols-1 max-w-sm gap-2">
      <StepUpPrompt
        action="Pay $1,250.00 to Fabrikam Supplies"
        challenge={challenge}
        onSubmitCode={async (code) => {
          await wait();
          if (code !== '123456') throw new Error('That code is not right. You have 4 more tries.');
          setChallenge((old) => ({ ...old, status: 'approved' }));
        }}
        onRestart={restart}
        onCancel={() => setChallenge((old) => ({ ...old, status: 'denied' }))}
      />
      <p className="text-center text-xs text-muted-foreground">In this preview, the code is 123456.</p>
    </div>
  );
}

export function States() {
  const action = 'Pay $1,250.00 to Fabrikam Supplies';
  const push: StepUpChallenge = {
    id: 'push',
    kind: 'push',
    status: 'waiting',
    method: { id: 'push:5', type: 'push', label: "Maya's iPhone" },
    numberMatch: 42,
    alternatives: [{ id: 'totp:57', type: 'totp', label: 'Authenticator app' }],
  };
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <StepUpPrompt action={action} challenge={push} onCancel={() => {}} onRestart={() => {}} />
      <StepUpPrompt action={action} onRedirect={() => {}} onCancel={() => {}} />
      <StepUpPrompt action={action} challenge={{ ...push, id: 'a', status: 'approved' }} />
      <StepUpPrompt action={action} challenge={{ ...push, id: 'b', status: 'expired' }} onCancel={() => {}} onRestart={() => {}} />
    </div>
  );
}

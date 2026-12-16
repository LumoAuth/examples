// Prints each step with its request, the decoded claims of a token and a link to
// the documentation. It never prints a token.

const SHOWN_CLAIMS = ['iss', 'sub', 'aud', 'scope', 'client_id', 'exp', 'iat', 'cnf'];

interface Step {
  title: string;
  method: string;
  url: string;
  status: number;
  note: string;
  token?: string;
  docs: string;
}

let count = 0;

export function trace(step: Step): void {
  count += 1;
  console.log(`\n[How this works #${count}] ${step.title} [${step.method} ${step.url} -> ${step.status}]`);
  console.log(`  Note: ${step.note}`);
  if (step.token) {
    const claims = JSON.parse(Buffer.from(step.token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    const shown = Object.fromEntries(SHOWN_CLAIMS.filter((name) => name in claims).map((name) => [name, claims[name]]));
    console.log(`  Decoded token claims: ${JSON.stringify(shown)}`);
  }
  console.log(`  Docs: ${step.docs}`);
}

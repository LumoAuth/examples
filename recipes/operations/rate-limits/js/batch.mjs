// Run a batch of permission checks, and wait each time that LumoAuth answers
// 429 Too Many Requests.
//
//   node operations/rate-limits/js/batch.mjs
import { LumoAuthBackend, LumoAuthRateLimitError } from '@lumoauth/backend';

const lumo = new LumoAuthBackend({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  secretKey: process.env.LUMOAUTH_API_KEY,
  // The cache would answer repeated checks without a request. The batch
  // wants every call to reach LumoAuth.
  cache: false,
});

const calls = Number(process.env.CALLS ?? 20);
const maxAttempts = 5;
const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

let answered = 0;
let waits = 0;
for (let call = 1; call <= calls; call++) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      // users.view is a built-in permission, so the batch needs no role.
      await lumo.permissions.check('users.view', undefined, { userId: process.env.USER_ID });
      answered++;
      break;
    } catch (error) {
      // Any other error is not a reason to wait.
      if (!(error instanceof LumoAuthRateLimitError)) throw error;
      if (attempt === maxAttempts) {
        console.log(`call ${call}: still 429 after ${maxAttempts} attempts`);
        break;
      }
      // Retry-After is the number of seconds that LumoAuth asks you to wait.
      // Without it, wait 1, 2, 4, 8 seconds. The random part stops many
      // clients from trying again at the same moment.
      const hint = error.retryAfter;
      const wait = (hint ?? 2 ** (attempt - 1)) + Math.random() * 0.5;
      waits++;
      console.log(`call ${call}: 429, ${hint === undefined ? 'no Retry-After' : `Retry-After ${hint} s`}, waiting ${wait.toFixed(1)} s`);
      await sleep(wait);
    }
  }
}

console.log(`${answered} of ${calls} calls answered, ${waits} waits`);
if (answered < calls) process.exit(1);

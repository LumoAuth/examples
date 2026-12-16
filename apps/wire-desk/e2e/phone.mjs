// A stand-in for the treasurer's phone, for tests only.
//
// It does over HTTP what the LumoAuth app does on a phone: it sets itself up as a device of
// the treasurer, reads the waiting requests, and signs each answer with its own P-256 key.
// The calls are the documented ones: https://docs.lumoauth.dev/agents/mobile-approvals
//
// Setting up a phone starts in the treasurer's browser, so this needs Playwright and the
// password of the test treasurer (`npm run seed` prints it once):
//   npm install --no-save playwright && npx playwright install chromium
//   APPROVER_PASSWORD=… node e2e/walkthrough.mjs
// Use a test organization only. A key in a script approves without a person.
import crypto from 'node:crypto';

const P256_ORDER = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function signIn(page, { baseUrl, orgId, email, password }) {
  await page.goto(`${baseUrl}/orgs/${encodeURIComponent(orgId)}/login`);
  const cookieNotice = page.getByRole('button', { name: 'Necessary only' });
  if (await cookieNotice.count()) await cookieNotice.first().click();
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).first().waitFor();
  if (!(await passwordField.isVisible())) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.waitForURL((url) => !url.pathname.endsWith('/login'));
}

/** Returns the phone, or null when Playwright or the treasurer's password is missing. */
export async function setUpPhone({ baseUrl, orgId, email, password }) {
  if (!email || !password) return null;
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return null;
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  /** ECDSA P-256 over the challenge text: base64url(R || S), with S in the lower half. */
  function sign(challenge) {
    const raw = crypto.sign('sha256', Buffer.from(challenge, 'utf8'), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    const s = BigInt(`0x${raw.subarray(32).toString('hex')}`);
    if (s > P256_ORDER / 2n) {
      Buffer.from((P256_ORDER - s).toString(16).padStart(64, '0'), 'hex').copy(raw, 32);
    }
    return raw.toString('base64url');
  }

  async function post(path, body) {
    const url = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/push-auth/${path}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`POST ${path} answered HTTP ${response.status}: ${JSON.stringify(answer)}`);
    return answer;
  }

  let accountId;
  const pending = async () => {
    const iat = now();
    const signature = sign(`pending-requests:${accountId}:${iat}`);
    return (await post('pending', { account_id: accountId, iat, signature })).requests;
  };
  const details = (requestId) => {
    const iat = now();
    const signature = sign(`request-details:${requestId}:${accountId}:${iat}`);
    return post('request-details', { request_id: requestId, account_id: accountId, iat, signature });
  };
  const respond = (requestId, nonce, decision, number) => {
    const challenge =
      decision === 'deny'
        ? `deny-request:${requestId}:${nonce}`
        : `auth-request:${requestId}:${nonce}${number === undefined ? '' : `:${number}`}`;
    return post('respond', {
      request_id: requestId,
      account_id: accountId,
      action: decision,
      signature: sign(challenge),
      ...(number === undefined ? {} : { number }),
    });
  };
  /** Every /jit/* call is signed over a fresh nonce from the server. */
  const signedJit = async (path, challengeFor, body = {}) => {
    const { challenge_nonce: nonce } = await post('jit/challenge', { account_id: accountId });
    const iat = now();
    return post(`jit/${path}`, {
      ...body,
      account_id: accountId,
      challenge_nonce: nonce,
      iat,
      signature: sign(`${challengeFor}:${nonce}:${iat}`),
    });
  };
  async function waitFor(find, what, timeoutMs = 60_000) {
    for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(6500)) {
      const found = await find();
      if (found) return found;
    }
    throw new Error(`The phone got no ${what}.`);
  }

  // The treasurer starts the setup in My account, and approves the test on the phone.
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(20_000);
    await signIn(page, { baseUrl, orgId, email, password });
    await page.goto(`${baseUrl}/account/security`);
    await page.getByText('Add a sign-in method').first().click();
    await page.getByText('LumoAuth app').last().click();
    const started = page.waitForResponse((response) => response.url().includes('/start-enrollment'));
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const { enrollment_token: token } = await (await started).json();

    const iat = now();
    const { kty, crv, x, y } = publicKey.export({ format: 'jwk' });
    const enrolled = await post('complete-enrollment', {
      enrollment_token: token,
      public_key: JSON.stringify({ kty, crv, x, y }),
      fcm_token: `stand-in-${crypto.randomUUID()}`,
      device_name: 'Wire Desk test phone',
      platform: 'android',
      iat,
      enrollment_signature: sign(`enroll:${token}:${iat}`),
    });
    accountId = enrolled.account_id;

    const shown = await page.waitForResponse(
      async (response) =>
        response.url().includes('/enrollment-status/') &&
        (await response.json().catch(() => ({}))).number_match !== undefined,
    );
    const number = Number((await shown.json()).number_match);
    const test = (await pending()).find((request) => request.purpose === 'enroll_test');
    const { challenge_nonce: nonce } = await details(test.request_id);
    await respond(test.request_id, nonce, 'approve', number);
    // The page moves on by itself when the phone is active.
    await page.waitForURL((url) => !url.pathname.endsWith('/secure-account/push'));
  } finally {
    await browser.close();
  }

  return {
    /** Answers the prompt of `require_approval` whose text contains `text`. */
    async answerPrompt(decision, text) {
      const prompt = await waitFor(
        async () => (await pending()).find((r) => r.purpose === 'agent' && r.summary?.includes(text)),
        `prompt with "${text}"`,
      );
      const shown = await details(prompt.request_id);
      await respond(prompt.request_id, shown.challenge_nonce, decision);
      return shown;
    },
    /** Answers the permission request (JIT) whose details name `identifier`. */
    async answerPermission(decision, identifier) {
      const request = await waitFor(
        async () =>
          (await signedJit('list', 'jit-list')).pending_requests.find((r) => r.summary?.includes(identifier)),
        `permission request for ${identifier}`,
      );
      const id = request.request_id;
      const shown = await signedJit('details', `jit-details:${id}`, { jit_request_id: id });
      await signedJit('respond', `jit-${decision}:${id}`, { jit_request_id: id, action: decision });
      return shown;
    },
    /** Removes the phone from the treasurer's account. */
    async remove() {
      const iat = now();
      await post('unenroll', { account_id: accountId, iat, signature: sign(`unenroll:${accountId}:${iat}`) });
    },
  };
}

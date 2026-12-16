<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import HowThisWorks from './components/HowThisWorks.vue';
import MissingConfig from './components/MissingConfig.vue';
import ReplayTester from './components/ReplayTester.vue';
import {
  CONSOLE_URL,
  PAYMENTS_API_URL,
  clearTrace,
  fetchAuditEvents,
  fetchConfig,
  fetchSession,
  fetchTrace,
  formatMoney,
  introspectSessionToken,
  logoutSession,
  startFapiSignIn,
  submitPayment,
  type BrightpayConfig,
  type FlowStep,
  type SessionResponse,
  type StepUpChallenge,
} from './lib/brightpay';

const loading = ref(true);
const apiOffline = ref(false);
const config = ref<BrightpayConfig | null>(null);
const session = ref<SessionResponse | null>(null);
const traceSteps = ref<FlowStep[]>([]);

const payee = ref('Acme Utilities');
const reference = ref('UTIL-2026-884');
const amountDollars = ref('85.00');

const paying = ref(false);
const statusBanner = ref<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);
const pendingStepUp = ref<StepUpChallenge | null>(null);
const introspectionResult = ref<Record<string, unknown> | null>(null);
const auditEvents = ref<Array<Record<string, unknown>>>([]);
const auditNote = ref('');

const stepUpThreshold = computed(() => config.value?.stepUpThresholdCents ?? 50000);
const amountCents = computed(() => Math.round(Number(amountDollars.value || 0) * 100));
const isHighValue = computed(() => amountCents.value > stepUpThreshold.value);

async function refreshAll(): Promise<void> {
  try {
    const [cfg, sess, trace] = await Promise.all([
      fetchConfig(),
      fetchSession(),
      fetchTrace(),
    ]);
    config.value = cfg;
    session.value = sess;
    traceSteps.value = trace.steps;
    apiOffline.value = false;
  } catch {
    apiOffline.value = true;
  } finally {
    loading.value = false;
  }
}

async function refreshTraceOnly(): Promise<void> {
  try {
    const trace = await fetchTrace();
    traceSteps.value = trace.steps;
  } catch {
    // Ignore transient poll failure.
  }
}

async function handleClearTrace(): Promise<void> {
  await clearTrace();
  traceSteps.value = [];
}

async function handleSignIn(): Promise<void> {
  statusBanner.value = null;
  try {
    const res = await startFapiSignIn();
    window.location.href = res.authorizeUrl;
  } catch (err) {
    statusBanner.value = {
      kind: 'err',
      text: err instanceof Error ? err.message : 'Failed to start FAPI 2.0 PAR sign-in.',
    };
    await refreshTraceOnly();
  }
}

async function handleSignOut(): Promise<void> {
  statusBanner.value = null;
  const { endSessionUrl } = await logoutSession();
  // The Payments API revoked the tokens. This redirect also ends the LumoAuth
  // session, and LumoAuth returns the browser to this page.
  window.location.href = endSessionUrl || '/';
}

const SIGN_IN_ERRORS: Record<string, string> = {
  access_denied: 'You did not allow Brightpay to use your account.',
  unknown_sign_in: 'This sign-in did not start in this browser, or it is too old. Start again.',
  unsigned_response: 'The answer had no signature, so Brightpay did not use it.',
  invalid_response: 'The signed answer could not be verified.',
  par_failed: 'LumoAuth did not accept the pushed request.',
  token_exchange_failed: 'LumoAuth did not accept the code.',
};

function selectPreset(kind: 'small' | 'large'): void {
  pendingStepUp.value = null;
  statusBanner.value = null;
  if (kind === 'small') {
    payee.value = 'Acme Utilities';
    reference.value = 'UTIL-2026-884';
    amountDollars.value = '85.00';
  } else {
    payee.value = 'Contoso Mortgage';
    reference.value = 'MORT-2026-112';
    amountDollars.value = '1250.00';
  }
}

async function handlePay(): Promise<void> {
  if (!payee.value.trim() || amountCents.value <= 0) return;
  paying.value = true;
  pendingStepUp.value = null;
  statusBanner.value = null;

  try {
    const result = await submitPayment({
      payee: payee.value.trim(),
      reference: reference.value.trim() || 'BILL-PAY',
      amountCents: amountCents.value,
    });
    if (result.ok) {
      statusBanner.value = {
        kind: 'ok',
        text: `Payment ${result.payment.id} settled: ${formatMoney(result.payment.amountCents)} to ${result.payment.payee}.`,
      };
      session.value = await fetchSession();
    } else if (result.stepUp) {
      pendingStepUp.value = result.stepUp;
      statusBanner.value = {
        kind: 'warn',
        text: `Step-up authentication required (RFC 9470): ${result.error}`,
      };
    } else {
      statusBanner.value = { kind: 'err', text: `Payment refused: ${result.error}` };
      if (result.status === 401) session.value = await fetchSession();
    }
  } catch (err) {
    statusBanner.value = {
      kind: 'err',
      text: err instanceof Error ? err.message : 'Payment submission failed.',
    };
  } finally {
    paying.value = false;
    await refreshTraceOnly();
  }
}

async function handleStepUpRetry(): Promise<void> {
  if (!pendingStepUp.value) return;
  try {
    const res = await startFapiSignIn({
      acr_values: pendingStepUp.value.acr_values || 'urn:lumoauth:acr:mfa',
      max_age: pendingStepUp.value.max_age || 300,
      pending_payment: {
        payee: payee.value.trim(),
        reference: reference.value.trim() || 'BILL-PAY',
        amountCents: amountCents.value,
      },
    });
    window.location.href = res.authorizeUrl;
  } catch (err) {
    statusBanner.value = {
      kind: 'err',
      text: err instanceof Error ? err.message : 'Could not initiate step-up PAR flow.',
    };
    await refreshTraceOnly();
  }
}

async function handleIntrospect(): Promise<void> {
  introspectionResult.value = await introspectSessionToken();
  await refreshTraceOnly();
}

async function handleLoadAuditEvents(): Promise<void> {
  const res = await fetchAuditEvents();
  auditEvents.value = res.events ?? [];
  auditNote.value = res.note ?? '';
}

onMounted(async () => {
  await refreshAll();

  const authError = new URLSearchParams(window.location.search).get('auth_error');
  if (authError) {
    window.history.replaceState({}, '', '/');
    statusBanner.value = {
      kind: 'err',
      text: `Sign-in failed. ${SIGN_IN_ERRORS[authError] ?? 'Read the last step in the panel.'}`,
    };
    return;
  }

  // After a step-up (RFC 9470) the server returns the payment that waited for it.
  const waiting = session.value?.pendingPayment;
  if (waiting) {
    payee.value = waiting.payee;
    reference.value = waiting.reference;
    amountDollars.value = (waiting.amountCents / 100).toFixed(2);
    await handlePay();
  }
});
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">BP</span>
        <div>
          <h1>Brightpay</h1>
          <p class="brand-sub">Northwind Financial &middot; FAPI 2.0 Advanced</p>
        </div>
      </div>

      <div class="topbar-actions">
        <a :href="CONSOLE_URL" target="_blank" rel="noreferrer" class="btn btn--ghost btn--sm">
          Call-Centre Console (CIBA) &nearr;
        </a>
        <button
          v-if="session?.signedIn"
          type="button"
          class="btn btn--secondary btn--sm"
          @click="handleSignOut"
        >
          Revoke &amp; sign out
        </button>
        <button
          v-else
          type="button"
          class="btn btn--primary btn--sm"
          :disabled="!config?.configured"
          @click="handleSignIn"
        >
          Sign in with FAPI 2.0
        </button>
      </div>
    </header>

    <main class="layout">
      <div class="main-col">
        <MissingConfig
          v-if="!loading && (apiOffline || (config && !config.configured))"
          :missing="config?.missing ?? []"
          :api-offline="apiOffline"
          :api-url="PAYMENTS_API_URL"
        />

        <div v-if="statusBanner" class="alert" :class="`alert--${statusBanner.kind}`">
          {{ statusBanner.text }}
        </div>

        <!-- Account Overview Card -->
        <section class="card balance-card">
          <div class="balance-row">
            <div>
              <span class="eyebrow">Everyday Checking &middot; BP-4821-009</span>
              <p class="balance-amount">
                {{ session?.signedIn ? formatMoney(session.balanceCents ?? 0) : '$ ----' }}
              </p>
            </div>
            <div class="posture-pills">
              <span class="badge badge--info">FAPI 2.0 Advanced</span>
              <span class="badge badge--info">PAR + ES256 JAR</span>
              <span class="badge badge--info">private_key_jwt</span>
              <span class="badge" :class="session?.signedIn ? 'badge--ok' : 'badge--muted'">
                {{ session?.signedIn ? 'DPoP Bound' : 'Signed out' }}
              </span>
            </div>
          </div>

          <div v-if="session?.signedIn" class="session-strip">
            <span><strong>Customer:</strong> {{ session.name || session.email || session.subject }}</span>
            <span><strong>ACR:</strong> <code>{{ session.acr || 'urn:lumoauth:acr:pwd' }}</code></span>
            <span v-if="session.amr?.length">
              <strong>AMR:</strong> <code>{{ session.amr.join(', ') }}</code>
            </span>
            <span><strong>DPoP cnf.jkt:</strong> <code>{{ session.dpopThumbprint }}</code></span>
          </div>

          <div v-else class="signin-cta">
            <p class="muted">
              Sign in through Brightpay's FAPI 2.0 server backend. The authorization request is
              signed as an ES256 request object and pushed via PAR so no parameters travel unprotected
              in the browser URL.
            </p>
            <button
              type="button"
              class="btn btn--primary"
              :disabled="!config?.configured"
              @click="handleSignIn"
            >
              Sign in with FAPI 2.0 (PAR + DPoP)
            </button>
          </div>
        </section>

        <!-- Bill Payment Form -->
        <section class="card">
          <div class="card-header">
            <div>
              <h3>Pay a bill</h3>
              <p class="muted">
                Bills over <strong>{{ formatMoney(stepUpThreshold) }}</strong> trigger an RFC 9470
                <code>insufficient_user_authentication</code> challenge for a fresh second factor.
              </p>
            </div>
            <div class="preset-group">
              <button type="button" class="btn btn--ghost btn--sm" @click="selectPreset('small')">
                Small bill ($85)
              </button>
              <button type="button" class="btn btn--ghost btn--sm" @click="selectPreset('large')">
                Large bill ($1,250)
              </button>
            </div>
          </div>

          <form class="pay-form" @submit.prevent="handlePay">
            <label>
              <span>Payee</span>
              <input v-model="payee" type="text" required placeholder="Acme Utilities" />
            </label>
            <label>
              <span>Reference</span>
              <input v-model="reference" type="text" placeholder="UTIL-2026-884" />
            </label>
            <label>
              <span>Amount (USD)</span>
              <input v-model="amountDollars" type="number" step="0.01" min="1" required />
            </label>
            <div class="pay-submit">
              <button
                type="submit"
                class="btn btn--primary"
                :disabled="!session?.signedIn || paying"
              >
                {{
                  paying
                    ? 'Sending with DPoP...'
                    : isHighValue
                      ? `Pay ${formatMoney(amountCents)} (Step-up MFA)`
                      : `Pay ${formatMoney(amountCents)}`
                }}
              </button>
            </div>
          </form>

          <div v-if="pendingStepUp" class="stepup-box">
            <div>
              <strong>Fresh second factor required (RFC 9470)</strong>
              <p class="muted">
                The Payments API answered <code>401 insufficient_user_authentication</code> with
                <code>acr_values="{{ pendingStepUp.acr_values }}"</code> and
                <code>max_age="{{ pendingStepUp.max_age }}"</code>.
              </p>
            </div>
            <button type="button" class="btn btn--primary" @click="handleStepUpRetry">
              Complete MFA step-up &amp; retry payment
            </button>
          </div>
        </section>

        <!-- DPoP Replay Tester -->
        <ReplayTester
          v-if="session?.signedIn && session.dpopThumbprint"
          :dpop-thumbprint="session.dpopThumbprint"
          @tested="refreshTraceOnly"
        />

        <!-- Payments Ledger -->
        <section class="card">
          <div class="card-header">
            <div>
              <h3>Recent payments</h3>
              <p class="muted">Includes both FAPI 2.0 web payments and phone-approved CIBA payments.</p>
            </div>
            <button type="button" class="btn btn--ghost btn--sm" @click="refreshAll">
              Sync ledger
            </button>
          </div>

          <table class="ledger">
            <thead>
              <tr>
                <th>Payee</th>
                <th>Channel</th>
                <th>ACR</th>
                <th class="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!session?.signedIn">
                <td colspan="4" class="muted">Sign in to see your payments.</td>
              </tr>
              <tr v-for="item in session?.payments ?? []" :key="item.id">
                <td>
                  <strong>{{ item.payee }}</strong>
                  <div class="muted small">{{ item.reference }} &middot; {{ item.id }}</div>
                </td>
                <td>
                  <span class="badge" :class="item.channel === 'call-centre-ciba' ? 'badge--warn' : 'badge--info'">
                    {{ item.channel === 'call-centre-ciba' ? 'CIBA phone' : 'Web FAPI 2.0' }}
                  </span>
                </td>
                <td><code>{{ item.acr || '-' }}</code></td>
                <td class="num"><strong>{{ formatMoney(item.amountCents) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </section>

        <!-- Token Introspection & Audit Trail -->
        <section class="card">
          <div class="card-header">
            <div>
              <h3>Token introspection &amp; audit evidence</h3>
              <p class="muted">
                Read the state of your token (RFC 7662), and your own events in the audit log.
              </p>
            </div>
            <div class="preset-group">
              <button
                v-if="session?.signedIn"
                type="button"
                class="btn btn--secondary btn--sm"
                @click="handleIntrospect"
              >
                Introspect token
              </button>
              <button
                v-if="session?.signedIn"
                type="button"
                class="btn btn--ghost btn--sm"
                @click="handleLoadAuditEvents"
              >
                Load audit logs
              </button>
              <a
                v-if="config?.siemPortalUrl"
                :href="config.siemPortalUrl"
                target="_blank"
                rel="noreferrer"
                class="btn btn--ghost btn--sm"
              >
                SIEM sink portal &nearr;
              </a>
            </div>
          </div>

          <pre v-if="introspectionResult" class="code-box">{{ JSON.stringify(introspectionResult, null, 2) }}</pre>
          <p v-if="auditNote" class="muted">{{ auditNote }}</p>
          <ul v-if="auditEvents.length > 0" class="audit-list">
            <li v-for="(ev, idx) in auditEvents.slice(0, 6)" :key="idx">
              <code>{{ ev.eventType || ev.action || 'event' }}</code>
              <span class="muted">{{ ev.createdAt || '' }}</span>
            </li>
          </ul>
        </section>
      </div>

      <div class="side-col">
        <HowThisWorks
          :steps="traceSteps"
          @refresh="refreshTraceOnly"
          @clear="handleClearTrace"
        />
      </div>
    </main>
  </div>
</template>

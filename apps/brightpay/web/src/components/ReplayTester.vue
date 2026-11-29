<script setup lang="ts">
import { computed, ref } from 'vue';
import { PAYMENTS_API_URL, runReplayTests, type ReplayTestResult } from '../lib/brightpay';

const props = defineProps<{
  accessToken: string;
  dpopThumbprint: string;
}>();

const emit = defineEmits<{
  (e: 'tested'): void;
}>();

const running = ref(false);
const results = ref<ReplayTestResult[]>([]);
const copied = ref(false);
const errorMessage = ref('');

const curlCommand = computed(
  () =>
    `curl -i -H "Authorization: Bearer ${props.accessToken}" ${PAYMENTS_API_URL}/api/payments/account`,
);

async function copyCurl(): Promise<void> {
  try {
    await navigator.clipboard.writeText(curlCommand.value);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch {
    copied.value = false;
  }
}

async function executeTests(): Promise<void> {
  running.value = true;
  errorMessage.value = '';
  try {
    const res = await runReplayTests();
    results.value = res.results;
    emit('tested');
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : 'Replay tests failed.';
  } finally {
    running.value = false;
  }
}
</script>

<template>
  <section class="card">
    <div class="card-header">
      <div>
        <h3>DPoP sender-constraint &amp; replay test</h3>
        <p class="muted">
          Your token is cryptographically bound to <code>cnf.jkt={{ dpopThumbprint }}</code>.
          Prove that a stolen token or copied proof is refused.
        </p>
      </div>
      <button type="button" class="btn btn--secondary" :disabled="running" @click="executeTests">
        {{ running ? 'Testing...' : 'Run DPoP attack tests' }}
      </button>
    </div>

    <div class="curl-box">
      <div class="curl-box__bar">
        <span>Try replaying this token as a plain Bearer token with curl:</span>
        <button type="button" class="link-btn" @click="copyCurl">
          {{ copied ? 'Copied!' : 'Copy curl command' }}
        </button>
      </div>
      <pre class="curl-code">{{ curlCommand }}</pre>
    </div>

    <p v-if="errorMessage" class="alert alert--err">{{ errorMessage }}</p>

    <ul v-if="results.length > 0" class="replay-list">
      <li v-for="item in results" :key="item.test" class="replay-item">
        <div>
          <strong>{{ item.label }}</strong>
          <p class="muted">
            <template v-if="item.firstStatus !== undefined">
              First request: HTTP {{ item.firstStatus }}, replayed request: HTTP {{ item.secondStatus }}
              (<code>{{ item.error || 'invalid_dpop_proof' }}</code>)
            </template>
            <template v-else>
              Response: HTTP {{ item.status }} (<code>{{ item.error || 'invalid_token' }}</code>)
            </template>
          </p>
        </div>
        <span class="badge" :class="item.blocked ? 'badge--ok' : 'badge--err'">
          {{ item.blocked ? 'Blocked' : 'Unexpected' }}
        </span>
      </li>
    </ul>
  </section>
</template>

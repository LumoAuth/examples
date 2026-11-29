<script setup lang="ts">
import { ref } from 'vue';
import { decodeTokenForDisplay, type FlowStep } from '../lib/brightpay';

defineProps<{
  steps: FlowStep[];
  title?: string;
}>();

const emit = defineEmits<{
  (e: 'refresh'): void;
  (e: 'clear'): void;
}>();

const open = ref(true);
const expandedStepId = ref<string | null>(null);

function toggleToken(stepId: string): void {
  expandedStepId.value = expandedStepId.value === stepId ? null : stepId;
}

function statusClass(status?: number): string {
  if (status === undefined) return '';
  return status >= 400 ? 'status--err' : 'status--ok';
}
</script>

<template>
  <div v-if="!open" class="htw-collapsed">
    <button type="button" class="btn btn--secondary btn--sm" @click="open = true">
      Show "{{ title ?? 'How this works' }}" ({{ steps.length }})
    </button>
  </div>

  <aside v-else class="htw-panel" :aria-label="title ?? 'How this works'">
    <header class="htw-header">
      <div>
        <h2>{{ title ?? 'How this works' }}</h2>
        <p class="htw-subtitle">Live FAPI 2.0, PAR, DPoP, and RFC 9470 trace</p>
      </div>
      <div class="htw-actions">
        <button type="button" class="btn btn--ghost btn--sm" @click="emit('refresh')">
          Refresh
        </button>
        <button type="button" class="btn btn--ghost btn--sm" @click="emit('clear')">
          Clear
        </button>
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          aria-label="Hide the panel"
          @click="open = false"
        >
          Hide
        </button>
      </div>
    </header>

    <p v-if="steps.length === 0" class="htw-empty">
      Sign in with FAPI 2.0 or submit a bill payment to inspect the pushed request object,
      <code>request_uri</code>, DPoP key thumbprint (<code>cnf.jkt</code>), and server challenges.
    </p>

    <ol v-else class="htw-list">
      <li
        v-for="(step, idx) in steps"
        :key="step.id"
        class="htw-item"
        :class="`htw-item--${step.state}`"
      >
        <div class="htw-row">
          <span class="htw-dot" :class="`htw-dot--${step.state}`" aria-hidden="true">
            <template v-if="step.state === 'done'">&#10003;</template>
            <template v-else-if="step.state === 'failed'">&#10005;</template>
            <template v-else>&bull;</template>
          </span>
          <div class="htw-body">
            <p class="htw-title">
              <span class="htw-num">{{ idx + 1 }}.</span>
              {{ step.title }}
            </p>

            <p v-if="step.request" class="htw-req">
              <span class="method-pill">{{ step.request.method }}</span>
              <span class="htw-url">{{ step.request.url }}</span>
              <span v-if="step.status !== undefined" class="htw-status" :class="statusClass(step.status)">
                {{ step.status }}
              </span>
            </p>

            <p v-if="step.note" class="htw-note">{{ step.note }}</p>
            <p v-if="step.error" class="htw-error">{{ step.error }}</p>

            <div v-if="step.details && Object.keys(step.details).length > 0" class="htw-kv">
              <span v-for="(val, key) in step.details" :key="key" class="kv-chip">
                <strong>{{ key }}:</strong> {{ typeof val === 'object' ? JSON.stringify(val) : val }}
              </span>
            </div>

            <div class="htw-links">
              <button
                v-if="step.token"
                type="button"
                class="link-btn"
                :aria-expanded="expandedStepId === step.id"
                @click="toggleToken(step.id)"
              >
                {{ expandedStepId === step.id ? 'Hide decoded JWT' : 'Inspect decoded JWT' }}
              </button>
              <a
                v-if="step.docsHref"
                :href="step.docsHref"
                target="_blank"
                rel="noreferrer"
                class="docs-link"
              >
                Docs &nearr;
              </a>
            </div>
          </div>
        </div>

        <div
          v-if="expandedStepId === step.id && step.token"
          class="token-inspector"
        >
          <template v-if="decodeTokenForDisplay(step.token)">
            <div class="token-block">
              <span class="token-label">JOSE Header</span>
              <pre>{{ JSON.stringify(decodeTokenForDisplay(step.token)?.header, null, 2) }}</pre>
            </div>
            <div class="token-block">
              <span class="token-label">Payload Claims</span>
              <pre>{{ JSON.stringify(decodeTokenForDisplay(step.token)?.payload, null, 2) }}</pre>
            </div>
          </template>
          <p v-else class="muted">Opaque or non-JWT artifact.</p>
        </div>
      </li>
    </ol>
  </aside>
</template>

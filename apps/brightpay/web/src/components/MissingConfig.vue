<script setup lang="ts">
import type { MissingSetting } from '../lib/brightpay';

defineProps<{
  missing: MissingSetting[];
  apiOffline?: boolean;
  apiUrl: string;
}>();
</script>

<template>
  <section class="config-guard" role="alert">
    <div class="config-guard__header">
      <span class="badge badge--warn">Setup required</span>
      <h2>Finish configuring Brightpay before signing in</h2>
    </div>

    <p v-if="apiOffline" class="muted">
      The Vue web app could not reach the Go Payments API at <code>{{ apiUrl }}</code>.
      Start the stack with <code>npm run dev</code> (or run <code>go run .</code> inside
      <code>payments-api/</code>) and refresh this page.
    </p>

    <template v-else>
      <p class="muted">
        One or more required LumoAuth settings are missing from <code>.env</code>. Run
        <code>npm run seed</code> to generate the FAPI 2.0 ES256 key pair and register both
        applications, then copy the printed variables into <code>.env</code>.
      </p>

      <ul class="missing-list">
        <li v-for="item in missing" :key="item.name" class="missing-item">
          <div>
            <code class="missing-name">{{ item.name }}</code>
            <p class="muted">{{ item.description }}</p>
          </div>
          <a :href="item.portalUrl" target="_blank" rel="noreferrer" class="btn btn--secondary btn--sm">
            Open portal
          </a>
        </li>
      </ul>
    </template>
  </section>
</template>

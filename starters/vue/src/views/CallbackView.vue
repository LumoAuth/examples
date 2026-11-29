<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { useAuth } from '../auth/lumo';

const router = useRouter();
const { handleCallback } = useAuth();
const error = ref<string | null>(null);

onMounted(async () => {
  try {
    await handleCallback();
    await router.replace({ name: 'dashboard' });
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not complete sign-in.';
  }
});
</script>

<template>
  <section>
    <h1>Signing in…</h1>
    <template v-if="error">
      <p class="error">{{ error }}</p>
      <RouterLink to="/">Back to home</RouterLink>
    </template>
    <p v-else>Exchanging your authorization code for tokens…</p>
  </section>
</template>

<style scoped>
.error {
  color: #b91c1c;
}
</style>

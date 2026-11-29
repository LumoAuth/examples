<script setup lang="ts">
import { ref } from 'vue';
import { RouterLink } from 'vue-router';
import { useAuth } from '../auth/lumo';

const { state, signIn } = useAuth();
const error = ref<string | null>(null);

async function handleSignIn() {
  error.value = null;
  try {
    await signIn();
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Sign-in failed.';
  }
}
</script>

<template>
  <section>
    <h1>LumoAuth Vue Starter</h1>

    <p v-if="!state.isConfigured">
      Copy <code>.env.example</code> to <code>.env</code> and set
      <code>VITE_LUMOAUTH_ORG_ID</code> and <code>VITE_LUMOAUTH_CLIENT_ID</code>
      to enable sign-in.
    </p>

    <template v-else-if="state.isSignedIn">
      <p>
        Signed in as
        <strong>{{ state.user?.name || state.user?.email || state.user?.sub }}</strong>.
      </p>
      <p>
        <RouterLink to="/dashboard">Open the protected dashboard</RouterLink>
      </p>
    </template>

    <template v-else>
      <p>Sign in with the hosted page using OAuth 2.0 Authorization Code and PKCE.</p>
      <button type="button" @click="handleSignIn">Sign in</button>
    </template>

    <p v-if="error" class="error">{{ error }}</p>
  </section>
</template>

<style scoped>
.error {
  color: #b91c1c;
}
</style>

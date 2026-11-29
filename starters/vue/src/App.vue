<script setup lang="ts">
import { ref } from 'vue';
import { RouterLink, RouterView } from 'vue-router';
import { useAuth } from './auth/lumo';

const { state, signIn, signOut } = useAuth();
const actionError = ref<string | null>(null);

async function handleSignIn() {
  actionError.value = null;
  try {
    await signIn();
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : 'Sign-in failed.';
  }
}
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <nav class="nav">
        <RouterLink to="/">Home</RouterLink>
        <RouterLink to="/dashboard">Dashboard</RouterLink>
      </nav>
      <div class="actions">
        <span v-if="!state.isLoaded">Loading…</span>
        <button v-else-if="state.isSignedIn" type="button" @click="signOut">
          Sign out
        </button>
        <button
          v-else
          type="button"
          :disabled="!state.isConfigured"
          @click="handleSignIn"
        >
          Sign in
        </button>
      </div>
    </header>

    <p v-if="actionError" class="error">{{ actionError }}</p>

    <main class="content">
      <RouterView />
    </main>
  </div>
</template>

<style>
:root {
  font-family: system-ui, -apple-system, sans-serif;
  line-height: 1.5;
  color: #111827;
  background: #ffffff;
}

body {
  margin: 0;
}

button {
  font: inherit;
  padding: 0.45rem 0.9rem;
  border: 1px solid #d1d5db;
  border-radius: 6px;
  background: #f9fafb;
  cursor: pointer;
}

button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>

<style scoped>
.shell {
  max-width: 720px;
  margin: 0 auto;
  padding: 1.5rem;
}

.topbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 1rem;
  border-bottom: 1px solid #e5e7eb;
}

.nav {
  display: flex;
  gap: 1rem;
}

.nav a {
  color: inherit;
  text-decoration: none;
}

.nav a.router-link-active {
  font-weight: 600;
}

.content {
  padding-top: 1.5rem;
}

.error {
  color: #b91c1c;
}
</style>

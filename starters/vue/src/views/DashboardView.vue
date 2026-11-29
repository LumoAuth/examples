<script setup lang="ts">
import { ref } from 'vue';
import { useAuth } from '../auth/lumo';

const { state, checkPermission, signOut } = useAuth();

const checking = ref(false);
const canEdit = ref<boolean | null>(null);
const checkError = ref<string | null>(null);

async function runPermissionCheck() {
  checking.value = true;
  checkError.value = null;
  try {
    canEdit.value = await checkPermission('documents.edit');
  } catch (err) {
    canEdit.value = null;
    checkError.value =
      err instanceof Error ? err.message : 'Permission check failed.';
  } finally {
    checking.value = false;
  }
}
</script>

<template>
  <section>
    <h1>Dashboard</h1>

    <dl class="profile">
      <dt>User</dt>
      <dd>{{ state.user?.name || '—' }}</dd>
      <dt>Email</dt>
      <dd>{{ state.user?.email || '—' }}</dd>
      <dt>Subject</dt>
      <dd><code>{{ state.user?.sub || '—' }}</code></dd>
    </dl>

    <h2>Permission check</h2>
    <div class="row">
      <button type="button" :disabled="checking" @click="runPermissionCheck">
        {{ checking ? 'Checking…' : 'Check documents.edit' }}
      </button>
      <button type="button" :disabled="canEdit !== true">
        Edit document
      </button>
    </div>

    <p v-if="canEdit === true">
      Allowed: this user has <code>documents.edit</code>.
    </p>
    <p v-else-if="canEdit === false">
      Denied: this user does not have <code>documents.edit</code>.
    </p>
    <p v-if="checkError" class="error">{{ checkError }}</p>

    <p class="footer">
      <button type="button" @click="signOut">Sign out</button>
    </p>
  </section>
</template>

<style scoped>
.profile {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.4rem 1rem;
  margin: 1rem 0 1.5rem;
}

.profile dt {
  font-weight: 600;
}

.profile dd {
  margin: 0;
}

.row {
  display: flex;
  gap: 0.75rem;
  align-items: center;
}

.error {
  color: #b91c1c;
}

.footer {
  margin-top: 2rem;
}
</style>

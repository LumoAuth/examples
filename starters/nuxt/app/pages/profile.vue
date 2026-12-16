<script setup lang="ts">
const user = await useProtected<{ id: string, email?: string }>('/api/profile')
</script>

<template>
  <main v-if="user">
    <h1>Profile</h1>
    <dl>
      <dt>User ID</dt>
      <dd>{{ user.id }}</dd>
      <dt>Email</dt>
      <dd>{{ user.email }}</dd>
    </dl>
    <p><NuxtLink to="/">Home</NuxtLink></p>
  </main>
</template>

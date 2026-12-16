<script setup lang="ts">
const editor = await useProtected<{ permission: string }>('/api/editor')
</script>

<template>
  <main v-if="editor">
    <h1>Editor</h1>
    <p>You hold the permission <code>{{ editor.permission }}</code>.</p>
    <p><NuxtLink to="/">Home</NuxtLink></p>
  </main>
</template>

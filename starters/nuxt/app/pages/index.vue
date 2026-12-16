<script setup lang="ts">
useHead({ title: 'LumoAuth Nuxt Starter' })
const { data } = await useFetch('/api/me')
const user = computed(() => data.value?.user)
</script>

<template>
  <main v-if="user">
    <h1>Hi {{ user.email ?? user.id }}</h1>
    <p><NuxtLink to="/profile">Profile</NuxtLink> &middot; <NuxtLink to="/editor">Editor</NuxtLink></p>
    <form method="post" action="/auth/logout"><button>Sign out</button></form>
  </main>
  <main v-else>
    <h1>You are signed out</h1>
    <p><a href="/auth/login">Sign in</a></p>
  </main>
</template>

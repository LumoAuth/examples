<script setup lang="ts">
import type { NuxtError } from '#app'

defineProps<{ error: NuxtError }>()
</script>

<template>
  <h1>{{ error.statusCode }}</h1>
  <p>{{ error.message }}</p>
  <p><a href="/">Home</a></p>
</template>

<!-- The start page: a sign-in button, or the profile of the signed-in person. -->
<script setup>
import { onMounted, ref } from 'vue';
import { auth, callbackPath, finishSignIn, session, signIn, signOut } from './auth.js';

const status = ref('loading');
const user = ref(null);
const answer = ref('');
const error = ref('');

onMounted(async () => {
  try {
    if (window.location.pathname === callbackPath) {
      await finishSignIn();
      window.history.replaceState({}, '', '/');
    }
    // Reads the tokens that an earlier page load stored.
    await session.hydrate();
    if (session.getSnapshot().isSignedIn) {
      user.value = await auth.getUserInfo(await session.getToken());
    }
  } catch (reason) {
    error.value = reason.message;
  }
  status.value = session.getSnapshot().status;
});

// getToken() returns the access token and renews it first when it is about
// to expire. Send it to your own API in the same way.
async function callApi() {
  const token = await session.getToken();
  const info = await auth.getUserInfo(token);
  answer.value = `UserInfo with the access token: sub ${info.sub}`;
}
</script>

<template>
  <main>
    <h1>Sign in through the hosted page</h1>
    <p v-if="error" role="alert">Sign-in did not finish: {{ error }}</p>
    <template v-if="status === 'unauthenticated'">
      <p>Nobody is signed in.</p>
      <button type="button" @click="signIn">Sign in</button>
    </template>
    <template v-if="status === 'authenticated' && user">
      <p>Signed in as {{ user.email }}</p>
      <p>Name: {{ user.name }}</p>
      <button type="button" @click="callApi">Call the API</button>
      <p>{{ answer }}</p>
      <button type="button" @click="signOut">Sign out</button>
    </template>
  </main>
</template>

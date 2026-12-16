<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>LumoAuth SvelteKit Starter</title></svelte:head>

{#if data.user}
	<h1>Hi {data.user.email ?? data.user.id}</h1>
	<p><a href="/profile">Profile</a> &middot; <a href="/editor">Editor</a></p>
	<form method="POST" action="/auth/logout"><button>Sign out</button></form>
{:else}
	<h1>You are signed out</h1>
	<p><a href="/auth/login" data-sveltekit-reload>Sign in</a></p>
{/if}

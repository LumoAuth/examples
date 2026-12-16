<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<h1>Profile</h1>
<dl>
	<dt>User ID</dt>
	<dd>{data.user.id}</dd>
	<dt>Email</dt>
	<dd>{data.user.email}</dd>
</dl>
<p><a href="/">Home</a></p>

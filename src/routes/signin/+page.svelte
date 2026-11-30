<script lang="ts">
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { Button, Notice, Page, PageHeader, TextField } from '$lib/components/ui';
	import { emailSignIn, passkeyError, passkeysSupported, signInWithPasskey } from '$lib/account-client';

	let { data }: { data: PageData } = $props();

	let email = $state('');
	let sending = $state(false);
	let sent = $state(false);
	let problem = $state('');
	let passkeys = $state(false);
	onMount(() => (passkeys = passkeysSupported()));

	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (sending) return;
		sending = true;
		problem = '';
		try {
			await emailSignIn(email.trim(), data.invite, data.returnTo);
			sent = true;
		} catch (cause) {
			problem = cause instanceof Error ? cause.message : 'The email couldn’t be sent.';
		} finally {
			sending = false;
		}
	}

	async function withPasskey() {
		problem = '';
		try {
			await signInWithPasskey();
			location.assign(data.returnTo || '/tables/');
		} catch (cause) {
			problem = passkeyError(cause);
		}
	}
</script>

<svelte:head>
	<title>Sign in - Sandtable</title>
	<meta name="description" content="Sign in to Sandtable with an emailed link or a passkey." />
</svelte:head>

<Nav />

<Page as="main" class="signin-page">
	<PageHeader
		trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Sign in', href: '', current: true }]}
		title={data.invite ? 'You’re invited' : 'Sign in'}
		description={data.invite ? 'Enter your email and we’ll send you a link to make your account.' : 'Enter your email and we’ll send you a link. There’s no password.'}
	/>

	{#if data.expired}<Notice tone="error">That sign-in link has expired or was already used. Ask for a new one below.</Notice>{/if}
	{#if problem}<Notice tone="error" role="alert">{problem}</Notice>{/if}

	{#if sent}
		<Notice role="status">Check your email. The link we sent to <strong>{email}</strong> works once, for 15 minutes.</Notice>
	{:else}
		<form class="signin" onsubmit={send}>
			<TextField label="Email" type="email" name="email" autocomplete="email webauthn" required bind:value={email} />
			<Button type="submit" variant="primary" disabled={sending || !email.trim()}>{sending ? 'Sending…' : 'Email me a link'}</Button>
		</form>
		{#if passkeys && !data.invite}
			<p class="or">Or, if you’ve added one, <Button variant="quiet" onclick={withPasskey}>sign in with a passkey</Button></p>
		{/if}
	{/if}

	<p class="small">Signing in keeps one cookie on this device so you stay signed in. <a href="/about/data/">How your data is handled</a>.</p>
</Page>

<style>
	.signin {
		display: grid;
		gap: var(--space-3);
		max-width: 24rem;
		margin-top: var(--space-5);
	}

	.signin :global(button) {
		justify-self: start;
	}

	.or,
	.small {
		margin-top: var(--space-5);
		color: var(--text-muted);
	}

	.small {
		font-size: var(--font-size-sm, 0.875rem);
	}
</style>

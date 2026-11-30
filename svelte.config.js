import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { execSync } from 'node:child_process';

/** Name the build after the code, not the clock, so an unchanged build keeps its chunk names. Falls back to the default. */
function codeVersion() {
	try {
		const tree = execSync('git ls-tree HEAD', { encoding: 'utf8' })
			.split('\n')
			.join('\n');
		return execSync('git hash-object --stdin', { input: tree, encoding: 'utf8' }).trim().slice(0, 12);
	} catch {
		return undefined;
	}
}

/** @type {import('@sveltejs/kit').Config} */
const config = {
	extensions: ['.svelte'],
	preprocess: [vitePreprocess()],

	kit: {
		version: { name: codeVersion() },
		// The adapter proxy cannot run our custom Worker or its Durable Object class.
		// Use `bun run preview` for the full Worker with local bindings.
		adapter: adapter({ config: 'wrangler.sveltekit.jsonc', platformProxy: { configPath: 'wrangler.sveltekit.jsonc' } }),
		// Writes are checked in the API routes themselves: a same-origin check and a CSRF token on every one.
		csrf: { trustedOrigins: ['*'] },
	}
};

export default config;

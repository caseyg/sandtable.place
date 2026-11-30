import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit()],
	// The tldraw key for workers.dev previews is a Workers Builds variable on Previews only; a build of main never carries it.
	define: { __TLDRAW_LICENSE_KEY__: JSON.stringify(process.env.PUBLIC_TLDRAW_LICENSE_KEY || ''), __TLDRAW_PREVIEW_LICENSE_KEY__: JSON.stringify(process.env.WORKERS_CI_BRANCH === 'main' ? '' : process.env.PUBLIC_TLDRAW_PREVIEW_LICENSE_KEY || '') },
	// The tables canvas (tldraw) is written in React.
	esbuild: { jsx: 'automatic' },
	build: { chunkSizeWarningLimit: 1000, reportCompressedSize: false }
});

import { sveltekit } from '@sveltejs/kit/vite';
import { createLogger, defineConfig } from 'vite';

// React packages mark themselves "use client", which means nothing outside a React framework; drop the 40-odd notices from build logs.
const logger = createLogger();
const warn = logger.warn;
logger.warn = (message, options) => {
	if (message.includes('Module level directives cause errors when bundled')) return;
	warn(message, options);
};

export default defineConfig({
	customLogger: logger,
	plugins: [sveltekit()],
	// The tldraw key for workers.dev previews is a Workers Builds variable on Previews only; a build of main never carries it.
	define: { __TLDRAW_LICENSE_KEY__: JSON.stringify(process.env.PUBLIC_TLDRAW_LICENSE_KEY || ''), __TLDRAW_PREVIEW_LICENSE_KEY__: JSON.stringify(process.env.WORKERS_CI_BRANCH === 'main' ? '' : process.env.PUBLIC_TLDRAW_PREVIEW_LICENSE_KEY || '') },
	// The tables canvas (tldraw) is written in React.
	esbuild: { jsx: 'automatic' },
	// The tables canvas (tldraw, ~2 MB) is already its own chunk, loaded only on a table page.
	build: {
		chunkSizeWarningLimit: 2500,
		reportCompressedSize: false
	}
});

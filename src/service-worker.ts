/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/*
 * Sandtable's service worker, which is what lets it be installed as an app. It keeps three things:
 *
 * - The offline page, the manifest and the app icons, saved when the worker installs, so an
 *   installed Sandtable opens to a page of its own (not the browser's error) when there's no internet.
 * - The site's code and styles (`/_app/immutable/`), saved as they're first loaded. Their names
 *   change whenever their contents do, so a saved copy is never stale, and a later visit loads
 *   them from the device. Copies the current build no longer uses are dropped when it takes over.
 * - Nothing else. Pages always come from the network, because they know who is signed in and are
 *   sent `no-store`; only when the network fails is the offline page shown instead. Sign-in, the
 *   API, tables' live connections, `/_app/version.json` (how an open tab learns of a deploy) and
 *   other sites are never touched.
 */

import { build, files, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;

const SHELL = `sandtable-shell-${version}`;
const ASSETS = 'sandtable-assets';
/** static/offline.html, at the address Cloudflare serves it from (it redirects `.html` away, and a redirected response can't answer a navigation). */
const OFFLINE = '/offline';
/** Saved on install: what the offline page and an installed app's launch need. */
const SHELL_FILES = [OFFLINE, ...files.filter((file) => file === '/manifest.webmanifest' || file.startsWith('/icons/'))];
/** The build's content-named code and styles. */
const BUILD = new Set(build.filter((file) => file.startsWith('/_app/immutable/')));

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(SHELL);
			await cache.addAll(SHELL_FILES);
			// Take over straight away: pages reload themselves onto a new deploy (see the layout), so there is no old page this worker could break.
			await sw.skipWaiting();
		})()
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) {
				if (key.startsWith('sandtable-shell-') && key !== SHELL) await caches.delete(key);
			}
			// Keep only the code this build uses.
			const assets = await caches.open(ASSETS);
			for (const request of await assets.keys()) {
				if (!BUILD.has(new URL(request.url).pathname)) await assets.delete(request);
			}
			await sw.clients.claim();
		})()
	);
});

/** A page, from the network; the offline page when the network can't be reached. */
async function page(event: FetchEvent): Promise<Response> {
	try {
		const preloaded = (await event.preloadResponse) as Response | undefined;
		return preloaded ?? (await fetch(event.request));
	} catch {
		return (await caches.match(OFFLINE, { cacheName: SHELL })) ?? Response.error();
	}
}

/** Code and styles: from the device once saved, else from the network and saved for next time. */
async function asset(request: Request): Promise<Response> {
	const cache = await caches.open(ASSETS);
	const saved = await cache.match(request);
	if (saved) return saved;
	const response = await fetch(request);
	if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
	return response;
}

sw.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== sw.location.origin) return;

	if (request.mode === 'navigate') {
		event.respondWith(page(event));
	} else if (BUILD.has(url.pathname)) {
		event.respondWith(asset(request));
	} else if (SHELL_FILES.includes(url.pathname)) {
		// The network first, so a changed icon or manifest shows; the saved copy when offline.
		event.respondWith(fetch(request).catch(async () => (await caches.match(request, { cacheName: SHELL })) ?? Response.error()));
	}
});

// Pages arrive sooner when the browser can start fetching one while the worker wakes.
sw.addEventListener('activate', (event) => {
	if (sw.registration.navigationPreload) event.waitUntil(sw.registration.navigationPreload.enable());
});

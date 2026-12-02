/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/*
 * Sandtable's service worker, which lets it be installed as an app and open tables offline. It keeps:
 *
 * - The offline page, the manifest and the app icons, saved when the worker installs, so an
 *   installed Sandtable opens to a page of its own (not the browser's error) when there's no internet.
 * - The site's code and styles (`/_app/immutable/`), all of the current build, saved when the worker
 *   installs (only what changed is downloaded). Their names change whenever their contents do, so a
 *   saved copy is never stale. Copies the current build no longer uses are dropped when it takes over.
 * - The list of tables and each table page opened (or kept ahead by the list, `keep-pages`), so they
 *   open offline. Pages always come from the network first; a kept copy answers only when the
 *   network can't. A table opened that way starts from the copy of its canvas on this device if
 *   that is newer (`$lib/offline-tables`). When a new build takes over, kept pages are fetched again,
 *   since they name the old build's code. Signing out deletes them.
 * - tldraw's fonts and icons and the site's typefaces, from their own servers, so a table offline
 *   looks as it does online.
 *
 * Sign-in, the API, tables' live connections and `/_app/version.json` (how an open tab learns of a
 * deploy) are never touched. Other pages are never kept: offline, they show the offline page.
 */

import { build, files, version } from '$service-worker';
import { deviceHasTable, logSync } from '$lib/offline-tables';

const sw = self as unknown as ServiceWorkerGlobalScope;

const SHELL = `sandtable-shell-${version}`;
const ASSETS = 'sandtable-assets';
const PAGES = 'sandtable-pages';
const FONTS = 'sandtable-fonts';
/** Other servers whose files a table needs to look right: tldraw's (versioned) and Adobe's typefaces. */
const FONT_HOSTS = new Set(['cdn.tldraw.com', 'use.typekit.net', 'p.typekit.net']);
/** The list of tables, and a table's own page (not its embed). */
const KEPT_PAGE = /^\/tables(?:\/[A-Za-z0-9_-]+)?\/?$/;
/** The table's `updated` a kept page was rendered with, so `keep-pages` fetches only tables changed since. */
const UPDATED = 'x-sandtable-updated';
/** When a page was kept, for the offline status page. */
const KEPT_AT = 'x-sandtable-kept';
/** static/offline.html, at the address Cloudflare serves it from (it redirects `.html` away, and a redirected response can't answer a navigation). */
const OFFLINE = '/offline';
/** Saved on install: what the offline page and an installed app's launch need. */
/** The page for tables made on this device without a connection (`routes/tables/draft`), the same for each. */
const DRAFT = '/tables/draft';
const SHELL_FILES = [OFFLINE, '/offline-status', DRAFT, ...files.filter((file) => file === '/manifest.webmanifest' || (file.startsWith('/icons/') && !file.startsWith('/icons/splash/')) || file === '/offline-status.js')];
/** The build's content-named code and styles. */
const BUILD = new Set(build.filter((file) => file.startsWith('/_app/immutable/')));

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(SHELL);
			await cache.addAll(SHELL_FILES);
			// The whole build's code, so any page opens offline. Files kept from the last build aren't fetched again.
			const assets = await caches.open(ASSETS);
			const have = new Set((await assets.keys()).map((request) => new URL(request.url).pathname));
			await Promise.allSettled([...BUILD].filter((file) => !have.has(file)).map((file) => assets.add(file)));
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
			// Kept pages name the last build's code: fetch them again, so they open with this one.
			const pages = await caches.open(PAGES);
			await Promise.allSettled(
				(await pages.keys()).map(async (request) => {
					const fresh = await fetch(request.url, { credentials: 'same-origin' });
					if (fresh.ok && !fresh.redirected) await pages.put(request.url, await stamp(fresh, (await pages.match(request))?.headers.get(UPDATED)));
					else if (fresh.status === 404 || fresh.status === 403 || fresh.redirected) await pages.delete(request);
				})
			);
			// Keep only the code this build uses.
			const assets = await caches.open(ASSETS);
			for (const request of await assets.keys()) {
				if (!BUILD.has(new URL(request.url).pathname)) await assets.delete(request);
			}
			await sw.clients.claim();
		})()
	);
});

/** Where a kept page is filed: its path without a trailing slash or query. */
const pageKey = (url: URL) => new URL(url.pathname.replace(/(.)\/$/, '$1'), url.origin).href;

/** A copy of a response that can be kept, marked with the table's `updated` it was rendered with. */
async function stamp(response: Response, updated: string | null | undefined): Promise<Response> {
	const headers = new Headers(response.headers);
	if (updated) headers.set(UPDATED, updated);
	headers.set(KEPT_AT, new Date().toISOString());
	return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

/**
 * How long a page we keep may take from the network before the kept copy answers instead: a phone
 * can have Wi-Fi with no internet behind it, and a request then hangs rather than failing.
 */
const PAGE_PATIENCE = 2500;

/** A page, from the network; when that fails or is slow, the kept copy if it is one we keep, else the offline page. */
async function page(event: FetchEvent): Promise<Response> {
	const url = new URL(event.request.url);
	const keepable = KEPT_PAGE.test(url.pathname);
	const kept = keepable ? ((await caches.match(pageKey(url), { cacheName: PAGES })) ?? (await caches.match(pageKey(url), { cacheName: SHELL }))) : undefined;
	// The page for tables made on this device is the same for each, and part of this build: from the device at once.
	if (url.pathname === DRAFT && kept) return kept;
	const network = (async () => {
		const preloaded = (await event.preloadResponse) as Response | undefined;
		const response = preloaded ?? (await fetch(event.request));
		if (keepable && response.ok && !response.redirected && /^text\/html/.test(response.headers.get('content-type') ?? '')) {
			const copy = response.clone();
			await caches.open(PAGES).then(async (pages) => pages.put(pageKey(url), await stamp(copy, (await pages.match(pageKey(url)))?.headers.get(UPDATED))));
		}
		return response;
	})();
	// The page from the network keeps going (and is kept for next time) when the kept copy answers first.
	event.waitUntil(network.then(() => undefined, () => undefined));
	try {
		const response = kept ? await Promise.race([network, new Promise<null>((resolve) => setTimeout(() => resolve(null), PAGE_PATIENCE))]) : await network;
		if (response) return response;
		event.waitUntil(logSync({ from: 'worker', what: 'served-kept-page', detail: `${url.pathname}: Sandtable slow to answer (over ${PAGE_PATIENCE / 1000}s), kept ${kept!.headers.get(KEPT_AT) ?? '?'}` }));
		return keptAnswer(url, kept!);
	} catch {
		if (url.pathname !== '/offline-status' && url.pathname !== DRAFT) event.waitUntil(logSync({ from: 'worker', what: kept ? 'served-kept-page' : 'served-offline-page', detail: kept ? `${url.pathname}, kept ${kept.headers.get(KEPT_AT) ?? '?'}` : `${url.pathname} ${keepable ? 'was never kept (open it in the app while online)' : 'is not a page that is kept'}` }));
		if (kept) return keptAnswer(url, kept);
		// No page kept for it, but its canvas is on this device (made here, or changed here): open that.
		const table = /^\/tables\/([a-z0-9-]+)\/?$/.exec(url.pathname)?.[1];
		if (table && table !== 'draft' && (await deviceHasTable(table))) return Response.redirect(`${DRAFT}?id=${table}`, 302);
		if (url.pathname === '/offline-status') return (await caches.match('/offline-status', { cacheName: SHELL })) ?? Response.error();
		return (await caches.match(OFFLINE, { cacheName: SHELL })) ?? Response.error();
	}
}

/**
 * A kept page, at its own address: it was rendered there without the trailing slash, and its links
 * to the site's code are relative to that, so `/tables/x/` goes on to `/tables/x`, as Sandtable would.
 */
function keptAnswer(url: URL, kept: Response): Response {
	return url.pathname !== new URL(pageKey(url)).pathname ? Response.redirect(pageKey(url) + url.search, 308) : kept;
}

/** Typefaces and tldraw's files: from the device once saved, refreshed in the background. */
async function font(event: FetchEvent): Promise<Response> {
	const cache = await caches.open(FONTS);
	const saved = await cache.match(event.request);
	const fresh = fetch(event.request).then(async (response) => {
		if (response.ok || response.type === 'opaque') await cache.put(event.request, response.clone());
		return response;
	});
	if (saved) {
		event.waitUntil(fresh.catch(() => undefined));
		return saved;
	}
	return fresh;
}

/**
 * Asked by the list of tables: keep these table pages for offline use. Each comes with the table's
 * `updated`, so one already kept as it is now isn't fetched again.
 */
sw.addEventListener('message', (event) => {
	const data = event.data as { type?: string; pages?: { href: string; updated: string }[] } | null;
	// The offline status page asks what this worker keeps.
	if (data?.type === 'status') {
		event.waitUntil(
			(async () => {
				const count = async (name: string) => (await (await caches.open(name)).keys()).length;
				const pages = await caches.open(PAGES);
				const kept = await Promise.all((await pages.keys()).map(async (request) => ({ path: new URL(request.url).pathname, updated: (await pages.match(request))?.headers.get(UPDATED) ?? null, fetched: (await pages.match(request))?.headers.get(KEPT_AT) ?? null })));
				const assets = await caches.open(ASSETS);
				const have = new Set((await assets.keys()).map((request) => new URL(request.url).pathname));
				event.ports[0]?.postMessage({ version, commit: __COMMIT__, branch: __BRANCH__, build: BUILD.size, buildKept: [...BUILD].filter((file) => have.has(file)).length, shell: await count(SHELL), fonts: await count(FONTS), pages: kept, preload: !!sw.registration.navigationPreload });
			})()
		);
		return;
	}
	if (data?.type !== 'keep-pages' || !Array.isArray(data.pages)) return;
	event.waitUntil(
		(async () => {
			const pages = await caches.open(PAGES);
			for (const { href, updated } of data.pages!.slice(0, 20)) {
				const url = new URL(href, sw.location.origin);
				if (url.origin !== sw.location.origin || !KEPT_PAGE.test(url.pathname)) continue;
				if ((await pages.match(pageKey(url)))?.headers.get(UPDATED) === updated) continue;
				try {
					const response = await fetch(pageKey(url), { credentials: 'same-origin' });
					if (response.ok && !response.redirected) await pages.put(pageKey(url), await stamp(response, updated));
				} catch {
					return; // Offline again: try another time.
				}
			}
		})()
	);
});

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
	if (FONT_HOSTS.has(url.hostname)) return event.respondWith(font(event));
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

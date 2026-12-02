/**
 * tldraw's SDK licence for sandtable.place. tldraw's keys are meant to be public, but this one is
 * not in the repository. It can come two ways: as a build variable `PUBLIC_TLDRAW_LICENSE_KEY`, baked
 * in here, or as the Worker's secret or variable of the same name, which the table's page reads when
 * it is served and hands to the canvas (`siteLicenseKey`). Without either, outside localhost, tldraw
 * shows the canvas for five seconds and then hides it.
 */
export const TLDRAW_LICENSE_KEY: string = typeof __TLDRAW_LICENSE_KEY__ === 'string' ? __TLDRAW_LICENSE_KEY__ : '';

/** The site's key for the canvas: the one the Worker was given, else the one the build baked in. */
export function siteLicenseKey(env?: { PUBLIC_TLDRAW_LICENSE_KEY?: string }): string {
	return env?.PUBLIC_TLDRAW_LICENSE_KEY?.trim() || TLDRAW_LICENSE_KEY;
}

/**
 * A second key for hosts the site's licence doesn't cover (workers.dev branch previews). Preview
 * builds get it from the Workers Builds variable `PUBLIC_TLDRAW_PREVIEW_LICENSE_KEY`, so production builds have none.
 */
export const TLDRAW_PREVIEW_LICENSE_KEY: string = typeof __TLDRAW_PREVIEW_LICENSE_KEY__ === 'string' ? __TLDRAW_PREVIEW_LICENSE_KEY__ : '';

const loopback = (host: string) => host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
const siteHost = (host: string) => host === 'sandtable.place' || host.endsWith('.sandtable.place');

/** A key's expiry is the date that ends its name, before the slash; tldraw allows evaluation keys no grace after it. */
function expired(key: string, now: Date): boolean {
	const date = /(\d{4}-\d{2}-\d{2})\//.exec(key)?.[1];
	return !!date && now.getTime() > Date.parse(`${date}T23:59:59Z`);
}

/** The key to hand tldraw on this host: the site's own wherever it applies, the preview key elsewhere. */
export function tldrawLicenseKey(hostname: string, previewKey = TLDRAW_PREVIEW_LICENSE_KEY, siteKey = TLDRAW_LICENSE_KEY): string {
	const host = hostname.toLowerCase();
	return siteHost(host) || loopback(host) || !previewKey ? siteKey : previewKey;
}

/** Whether the canvas stays up on this host. */
export function tldrawLicensed(hostname: string, previewKey = TLDRAW_PREVIEW_LICENSE_KEY, now = new Date(), siteKey = TLDRAW_LICENSE_KEY): boolean {
	const host = hostname.toLowerCase();
	if (loopback(host)) return true;
	if (siteHost(host)) return !!siteKey && !expired(siteKey, now);
	return !!previewKey && !expired(previewKey, now);
}

const REMEMBERED = 'sandtable-tldraw-key';

/**
 * The key, kept on this device for pages that open without the server: a table made here
 * (`/tables/draft`, built once and kept for offline), which has no Worker to hand it the key. A table
 * page served by Sandtable remembers the key it was given; `GET /api/tldraw-key` gives it otherwise.
 */
export function rememberLicenseKey(key: string | undefined): void {
	try {
		if (key) localStorage.setItem(REMEMBERED, key);
	} catch {
		/* No storage: the next served page hands the key again. */
	}
}

/** The key for a page the server didn't render: the one remembered here, else asked for, else the build's. */
export async function deviceLicenseKey(): Promise<string> {
	let kept = '';
	try {
		kept = localStorage.getItem(REMEMBERED) ?? '';
	} catch {
		/* No storage. */
	}
	if (kept) return kept;
	try {
		const response = await fetch('/api/tldraw-key', { signal: AbortSignal.timeout(3000) });
		const { key } = (await response.json()) as { key?: string };
		rememberLicenseKey(key);
		if (key) return key;
	} catch {
		/* Offline and never remembered: the build's key, if it has one. */
	}
	return TLDRAW_LICENSE_KEY;
}

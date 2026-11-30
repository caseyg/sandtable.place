/**
 * tldraw's SDK licence for sandtable.place. tldraw's keys are meant to be public, but this one is
 * not in the repository yet: builds get it from the variable `PUBLIC_TLDRAW_LICENSE_KEY`. Without a
 * key, outside localhost, tldraw shows the canvas for five seconds and then hides it.
 */
export const TLDRAW_LICENSE_KEY: string = typeof __TLDRAW_LICENSE_KEY__ === 'string' ? __TLDRAW_LICENSE_KEY__ : '';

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

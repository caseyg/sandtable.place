/**
 * Whether a request comes from this site's own pages. Safari sends `Origin: null` on a
 * same-origin form post when the page's document was first loaded under a no-referrer
 * policy (such as /account), even after client-side navigation to a form page. Fetch
 * metadata still says `same-origin` then, and pages cannot forge that header.
 */
export function sameOrigin(request: Request): boolean {
	const origin = request.headers.get('origin');
	if (origin === new URL(request.url).origin) return true;
	return (origin === null || origin === 'null') && request.headers.get('sec-fetch-site') === 'same-origin';
}

/** SvelteKit's form-origin policy, kept in the hook (the config turns its own off). */
export function forbiddenForm(request: Request, routeId: string | null): boolean {
	// A webhook is posted by another service, by design, and needs no cookie: its address is its key.
	if (routeId === '/api/sources/readwise/hook/[token]') return false;
	// OAuth's token and revocation endpoints take forms from apps anywhere, by design, and read no cookie.
	if (routeId === '/oauth/token' || routeId === '/oauth/revoke') return false;
	const mime = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) &&
		['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'].includes(mime ?? '') &&
		!sameOrigin(request);
}

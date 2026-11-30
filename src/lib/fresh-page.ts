/*
 * A tab left open keeps running the code it loaded, however many times the site has been deployed
 * since: a phone can show a days-old page as if it were today's. Coming back to such a tab loads the
 * page again, unless something is being typed into it; then the next link followed does (see the layout).
 */

/** Whether something on the page is being typed into: a reload would take the words with it. */
export function midEdit(element: Element | null | undefined): boolean {
	if (!element) return false;
	if (element.matches('input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="range"]), textarea, select')) return true;
	return !!element.closest('[contenteditable]:not([contenteditable="false"])');
}

interface Page {
	/** The page's document and window; the browser's own if left out. */
	doc?: Pick<Document, 'visibilityState' | 'activeElement' | 'addEventListener' | 'removeEventListener'>;
	win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
	reload?: () => void;
}

/**
 * Each time the page is come back to (its tab shown again, or the page restored by Back), asks
 * `check` whether the site has been deployed since it loaded, and loads it again if so. Returns what stops it.
 */
export function freshenOnReturn(check: () => Promise<boolean>, { doc = document, win = window, reload = () => location.reload() }: Page = {}): () => void {
	let asking = false;
	const returned = async () => {
		if (asking || doc.visibilityState !== 'visible') return;
		asking = true;
		try {
			if ((await check()) && !midEdit(doc.activeElement)) reload();
		} catch {
			/* Offline, or the check failed: the page stays as it is. */
		} finally {
			asking = false;
		}
	};
	const restored = (event: Event) => {
		if ((event as PageTransitionEvent).persisted) void returned();
	};
	doc.addEventListener('visibilitychange', returned);
	win.addEventListener('pageshow', restored);
	return () => {
		doc.removeEventListener('visibilitychange', returned);
		win.removeEventListener('pageshow', restored);
	};
}

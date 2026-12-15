import type { Reroute } from '@sveltejs/kit';

/** pile.sandtable.place is Sandpile: its front page is Sandpile's own, at the same address. */
export const reroute: Reroute = ({ url }) => {
	if (url.hostname.startsWith('pile.') && url.pathname === '/') return '/pile';
};

import type { HandleClientError } from '@sveltejs/kit';

/**
 * A page whose data couldn't be fetched for want of a connection: Safari can report itself online
 * with no way through (a captive network, Airplane mode with Wi-Fi on), so the error page is told
 * plainly, and loads the page whole for the service worker to answer (see `+error.svelte`).
 */
export const handleError: HandleClientError = ({ error, status }) => {
	if (status >= 500 && error instanceof TypeError) return { message: 'Sandtable couldn’t be reached.', offline: true };
	return undefined;
};

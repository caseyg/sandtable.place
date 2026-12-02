import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { siteLicenseKey } from '$lib/tldraw-license';

export const prerender = false;

/**
 * tldraw's licence key for this site, for a table page the server didn't render (a table made on
 * this device, `/tables/draft`). tldraw's keys are meant to be public: it's checked against the host.
 */
export const GET: RequestHandler = ({ platform }) => json({ key: siteLicenseKey(platform?.env) }, { headers: { 'cache-control': 'public, max-age=3600' } });

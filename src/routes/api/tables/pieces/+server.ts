import type { RequestHandler } from './$types';
import { arenaBlockId, arenaChannelSlug, remotePiecesUrl } from '$lib/table-pieces';
import { isOwner } from '$lib/server/tables-api';
import { arenaBlockLead, arenaChannelPieces, cachedChannelPieces, keptPagePieces, remotePagePieces, type PieceBucket } from '$lib/server/table-pieces';
import { sourceBackend, sourcesFor } from '$lib/server/sources/access';
import { PRIVATE } from '$lib/server/tables-api';

export const prerender = false;

/**
 * Another site's paragraphs and pictures (and the links in each paragraph), for the Add menu when a link is selected:
 * `?url=https://…`. An Are.na channel's address gives its blocks instead, and an Are.na block's the pieces of the page it saved (or its own paragraphs). In production only the signed-in owner may ask, so the site doesn't
 * fetch pages for anyone; previews allow the `?owner=demo` table, as they do everything else.
 *
 * What the site already holds is used before anything is asked for: its copy of Casey's saves (read as
 * whoever is asking, so only Casey is given what is private), then the pages read here before.
 */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	const address = remotePiecesUrl({ kind: 'link', url: url.searchParams.get('url') ?? '' });
	if (!address) return Response.json({ error: 'That isn’t a web address.' }, { status: 400 });
	// Production is every host this Worker answers on that isn't a branch preview or a local run, its workers.dev address included.
	const elsewhere = !!platform?.env?.AUTH_PREVIEW_ISSUER || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	const owner = await isOwner(request, platform?.env);
	if (!elsewhere && !owner) return Response.json({ error: 'Only the owner can do that.' }, { status: 403 });
	const sources = sourcesFor(sourceBackend(platform?.env), { owner });
	if (arenaChannelSlug(address)) {
		// A channel's blocks come from the site's copy, else Are.na itself. Casey's private ones are for Casey alone: anyone else is shown what Are.na shows the public.
		const env = platform?.env ?? {};
		try {
			const kept = sources ? await cachedChannelPieces(address, sources).catch(() => null) : null;
			const pieces = kept ?? (await arenaChannelPieces(address, { env: owner ? env : { ...env, ARENA_PAT: undefined } }));
			return Response.json({ pieces }, { headers: PRIVATE });
		} catch (error) {
			console.error('Table pieces: Are.na channel failed:', address, error);
			return Response.json({ pieces: [], error: 'Are.na couldn’t be reached.' }, { status: 502, headers: PRIVATE });
		}
	}
	let page = address;
	if (arenaBlockId(address)) {
		// A block leads to the page it saved, read below like any other, or to its own words.
		const env = platform?.env ?? {};
		try {
			const lead = await arenaBlockLead(address, { sources, deps: { env: owner ? env : { ...env, ARENA_PAT: undefined } } });
			const next = lead.page ? remotePiecesUrl({ kind: 'link', url: lead.page }) : null;
			if (!next || arenaBlockId(next) || arenaChannelSlug(next)) return Response.json({ pieces: lead.pieces ?? [], passages: lead.passages ?? [] }, { headers: PRIVATE });
			page = next;
		} catch (error) {
			console.error('Table pieces: Are.na block failed:', address, error);
			return Response.json({ pieces: [], error: 'Are.na couldn’t be reached.' }, { status: 502, headers: PRIVATE });
		}
	}
	try {
		const bucket = platform?.env?.PUBLISHING_STATE as PieceBucket | undefined;
		const { pieces, passages } = await keptPagePieces(page, { sources, bucket, read: (found) => remotePagePieces(page, undefined, undefined, found) });
		return Response.json({ pieces, passages }, { headers: PRIVATE });
	} catch (error) {
		console.error('Table pieces fetch failed:', page, error);
		return Response.json({ pieces: [], error: 'That page couldn’t be read.' }, { status: 502 });
	}
};

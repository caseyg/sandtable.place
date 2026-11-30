import type { RequestHandler } from './$types';
import { arenaBlockId, arenaChannelSlug, remotePiecesUrl } from '$lib/table-pieces';
import { viewerOf } from '$lib/server/accounts/session';
import { arenaBlockLead, arenaChannelPieces, cachedChannelPieces, keptPagePieces, remotePagePieces, type PieceBucket } from '$lib/server/table-pieces';
import { sourceBackend, sourcesFor } from '$lib/server/sources/access';
import { PRIVATE } from '$lib/server/tables-api';

export const prerender = false;

/**
 * Another site's paragraphs and pictures (and the links in each paragraph), for the Add menu when a link is selected:
 * `?url=https://…`. An Are.na channel's address gives its blocks instead, and an Are.na block's the pieces of the page it saved (or its own paragraphs). Only someone signed in may ask,
 * so the site doesn't fetch pages for anyone.
 *
 * What is already held is used before anything is asked for: the asker's own copy of their sources
 * (never anyone else's), then public pages read here before (`commons/pieces/`). Are.na is only ever
 * read as the public sees it: no token is passed.
 */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	const address = remotePiecesUrl({ kind: 'link', url: url.searchParams.get('url') ?? '' });
	if (!address) return Response.json({ error: 'That isn’t a web address.' }, { status: 400 });
	const viewer = await viewerOf(request, platform?.env);
	if (!viewer) return Response.json({ error: 'Sign in to take pieces from a page.' }, { status: 401, headers: PRIVATE });
	const sources = sourcesFor(sourceBackend(platform?.env, viewer.id), { owner: true });
	if (arenaChannelSlug(address)) {
		// A channel's blocks come from the asker's copy, else Are.na itself, as the public sees it.
		try {
			const kept = sources ? await cachedChannelPieces(address, sources).catch(() => null) : null;
			const pieces = kept ?? (await arenaChannelPieces(address, { env: {} }));
			return Response.json({ pieces }, { headers: PRIVATE });
		} catch (error) {
			console.error('Table pieces: Are.na channel failed:', address, error);
			return Response.json({ pieces: [], error: 'Are.na couldn’t be reached.' }, { status: 502, headers: PRIVATE });
		}
	}
	let page = address;
	if (arenaBlockId(address)) {
		// A block leads to the page it saved, read below like any other, or to its own words.
		try {
			const lead = await arenaBlockLead(address, { sources, deps: { env: {} } });
			const next = lead.page ? remotePiecesUrl({ kind: 'link', url: lead.page }) : null;
			if (!next || arenaBlockId(next) || arenaChannelSlug(next)) return Response.json({ pieces: lead.pieces ?? [], passages: lead.passages ?? [] }, { headers: PRIVATE });
			page = next;
		} catch (error) {
			console.error('Table pieces: Are.na block failed:', address, error);
			return Response.json({ pieces: [], error: 'Are.na couldn’t be reached.' }, { status: 502, headers: PRIVATE });
		}
	}
	try {
		const bucket = platform?.env?.STATE as PieceBucket | undefined;
		const { pieces, passages } = await keptPagePieces(page, { sources, bucket, read: (found) => remotePagePieces(page, undefined, undefined, found) });
		return Response.json({ pieces, passages }, { headers: PRIVATE });
	} catch (error) {
		console.error('Table pieces fetch failed:', page, error);
		return Response.json({ pieces: [], error: 'That page couldn’t be read.' }, { status: 502 });
	}
};

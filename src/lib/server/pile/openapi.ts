/**
 * The OpenAPI 3.1 description of `/v1`, served at `/v1/openapi.json`. Kept beside the shapes in
 * `v1.ts`; `tests/pile-api.test.ts` checks every path here has a route and every item field is described.
 */
import { API_VERSION } from './v1';

const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const nullable = (description: string) => ({ type: ['string', 'null'], description });
const int = (description: string) => ({ type: 'integer', description });
const query = (name: string, description: string, schema: Record<string, unknown> = { type: 'string' }, required = false) => ({ name, in: 'query', required, description, schema });
const list = (ref: string) => ({
	type: 'object', required: ['object', 'data', 'has_more', 'next_cursor', 'total'],
	properties: {
		object: { const: 'list' }, data: { type: 'array', items: { $ref: ref } }, has_more: { type: 'boolean' },
		next_cursor: { type: ['string', 'null'], description: 'Pass as `cursor` for the next page.' },
		total: { type: ['integer', 'null'], description: 'How many match in all, when known.' }
	}
});
const ok = (schema: Record<string, unknown>, description: string) => ({
	200: { description, content: { 'application/json': { schema } } },
	400: { $ref: '#/components/responses/Error' }, 401: { $ref: '#/components/responses/Error' }
});
const PAGE = [query('limit', 'How many to answer, 1 to 100. Default 20.', { type: 'integer', minimum: 1, maximum: 100 }), query('cursor', '`next_cursor` from the page before.')];
const FILTERS = [
	query('source', 'Only one source: `arena`, `bluesky`, `mastodon`, `raindrop`, `readwise`, `websites`, `bookmarks`, `uploads`.'),
	query('kind', 'Only one kind, in the source’s own word: `article`, `link`, `image`, `book`…'),
	query('collection', 'Only saves in this channel, collection, shelf or folder, by name.'),
	query('tag', 'Only saves with this tag.'),
	query('saved_after', 'Only saves made on or after this date.', { type: 'string', format: 'date' }),
	query('saved_before', 'Only saves made on or before this date.', { type: 'string', format: 'date' }),
	query('has_highlights', '`true` for saves with highlights only.', { type: 'boolean' })
];

export function openApi(origin: string) {
	return {
		openapi: '3.1.0',
		info: {
			title: 'Sandpile API', version: API_VERSION,
			description: 'Everything you’ve saved across Are.na, Bluesky, Mastodon, Raindrop, Readwise, websites, your browser and your uploads, in one shape. Read-only for now. Make a token at /account/developers. A token reads public saves only, unless you consented to private ones when you made it.'
		},
		servers: [{ url: origin }],
		security: [{ token: [] }],
		paths: {
			'/v1/items': { get: { operationId: 'listItems', summary: 'List saves', description: 'Newest first; best match first with `q`.', parameters: [query('q', 'Words to search for.'), ...FILTERS, ...PAGE], responses: ok(list('#/components/schemas/Item'), 'A page of saves.') },
				post: {
					operationId: 'saveItem', summary: 'Save into this app’s collection',
					description: 'Apps signed in with `scope=read save` only. Keeps a link, some text or a file in the app’s own private collection among the person’s saves, processes it, and answers it with what processing found (`processed`: words, screenshot, tags, embedding). Send JSON `{ "url" }` or `{ "text" }` (with optional `title` and `tags`), or `multipart/form-data` with `file` (up to 10 MB; text, Markdown, HTML and JSON are read).',
					requestBody: { required: true, content: {
						'application/json': { schema: { type: 'object', properties: { url: { type: 'string' }, text: { type: 'string' }, title: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } } } },
						'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, title: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } } } }
					} },
					responses: { 201: { description: 'The save, processed.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ItemFull' } } } }, 403: { $ref: '#/components/responses/Error' } }
				} },
			'/v1/items/{id}': {
				get: {
					operationId: 'retrieveItem', summary: 'Retrieve a save', description: 'With its text, highlights and links. Long text comes in parts: follow `text_next_offset`.',
					parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, query('text_offset', 'Where in the text to start.', { type: 'integer', minimum: 0 }), query('text_limit', 'Characters of text, 1 to 100000. Default 20000.', { type: 'integer', minimum: 1, maximum: 100000 })],
					responses: { ...ok({ $ref: '#/components/schemas/ItemFull' }, 'The save.'), 404: { $ref: '#/components/responses/Error' } }
				},
				delete: {
					operationId: 'deleteItem', summary: 'Delete one of this app’s saves', description: 'Apps with `save` only, and only saves they made.',
					parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
					responses: { ...ok({ type: 'object', properties: { id: { type: 'string' }, object: { const: 'item' }, deleted: { const: true } } }, 'Gone.'), 404: { $ref: '#/components/responses/Error' } }
				}
			},
			'/v1/items/{id}/similar': {
				get: {
					operationId: 'similarItems', summary: 'Saves like this one', description: 'By likeness of words or picture. Needs “Finding similar” turned on in your account.',
					parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, query('source', 'Only one source.'), query('limit', '1 to 50. Default 12.', { type: 'integer', minimum: 1, maximum: 50 })],
					responses: { ...ok(list('#/components/schemas/ScoredItem'), 'The most alike first.'), 404: { $ref: '#/components/responses/Error' } }
				}
			},
			'/v1/search': {
				get: {
					operationId: 'search', summary: 'Search saves', description: '`mode=words` (default) matches the words; `mode=meaning` finds saves about them, whether or not they use them.',
					parameters: [query('q', 'What to search for.', { type: 'string' }, true), query('mode', '`words` or `meaning`.', { type: 'string', enum: ['words', 'meaning'] }), ...FILTERS, ...PAGE],
					responses: ok(list('#/components/schemas/ScoredItem'), 'Matching saves.')
				}
			},
			'/v1/collections': { get: { operationId: 'listCollections', summary: 'List collections', description: 'Channels, collections, shelves and folders, largest first.', parameters: [query('source', 'Only one source.')], responses: ok(list('#/components/schemas/Collection'), 'Every collection.') } },
			'/v1/export': {
				get: {
					operationId: 'exportItems', summary: 'Export everything', description: 'Every save this token can see, whole, as one download: `jsonl` (one item a line, with text and highlights), `markdown` (a .zip with a Markdown file per save, in a folder per source) or `sql` (a SQLite script: `sqlite3 pile.db < sandpile.sql`). Written as it’s read, so it starts at once.',
					parameters: [query('format', '`jsonl` (default), `markdown` or `sql`.', { type: 'string', enum: ['jsonl', 'markdown', 'sql'] }), query('source', 'Only one source.')],
					responses: {
						200: { description: 'The download.', content: { 'application/x-ndjson': { schema: { $ref: '#/components/schemas/ExportItem' } }, 'application/zip': { schema: { type: 'string', format: 'binary' } }, 'application/sql': { schema: { type: 'string' } } } },
						400: { $ref: '#/components/responses/Error' }, 401: { $ref: '#/components/responses/Error' }
					}
				}
			},
			'/v1/connections': { get: { operationId: 'listConnections', summary: 'List connections', description: 'The services you’ve linked, whether each is working, and how much each holds.', responses: ok(list('#/components/schemas/Connection'), 'Every connection.') } }
		},
		components: {
			securitySchemes: { token: { type: 'http', scheme: 'bearer', bearerFormat: 'pile_…', description: 'A personal access token from /account/developers.' } },
			responses: {
				Error: {
					description: 'Something was wrong with the request, or on our side.',
					content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', required: ['type', 'code', 'message'], properties: { type: str('`invalid_request_error`, `authentication_error`, `not_found_error` or `api_error`.'), code: str('A short machine-readable reason.'), message: str('What went wrong, for a person.'), param: str('The parameter at fault.') } } } } } }
				}
			},
			schemas: {
				Item: {
					type: 'object',
					properties: {
						id: str('`itm_…`. Stays the same across syncs.'), object: { const: 'item' }, source: str('Where it was saved.'), source_id: str('Its id at the source.'),
						kind: str('What it is, in the source’s word.'), title: str('Its title.'), url: str('The page itself.'), open_url: nullable('Where the source opens it, when that isn’t the page.'),
						site: nullable('The site’s name.'), author: nullable('Who made it.'), image: nullable('Its picture.'), saved_at: nullable('When you saved it.'),
						tags: { type: 'array', items: { type: 'string' } }, collections: { type: 'array', items: { type: 'string' }, description: 'Channels, collections, shelves or folders it’s in.' },
						private: { type: 'boolean', description: 'Only you can see it. Answered only to tokens with private consent.' }, highlight_count: int('Highlights you made in it.'),
						text_length: int('Characters of text kept.'), excerpt: nullable('Words around a match, or its summary.')
					}
				},
				ScoredItem: { allOf: [{ $ref: '#/components/schemas/Item' }, { type: 'object', properties: { score: { type: 'number', description: 'Likeness, higher is closer (meaning searches only).' } } }] },
				ItemFull: {
					allOf: [{ $ref: '#/components/schemas/Item' }, {
						type: 'object',
						properties: {
							summary: nullable('Its summary.'), published: nullable('When it was published.'), updated: nullable('When it last changed at the source.'),
							links: { type: 'array', items: { type: 'string' } }, text: str('Its text as Markdown, from `text_offset`.'), text_from: nullable('`source` or `page`: where the text came from.'),
							text_offset: int('Where this part of the text starts.'), text_next_offset: { type: ['integer', 'null'], description: 'Where the next part starts, or null at the end.' },
							highlights: { type: 'array', items: { $ref: '#/components/schemas/Highlight' } }
						}
					}]
				},
				ExportItem: {
					allOf: [{ $ref: '#/components/schemas/Item' }, {
						type: 'object', description: 'One line of a `jsonl` export: a save whole.',
						properties: {
							summary: nullable('Its summary.'), published: nullable('When it was published.'), updated: nullable('When it last changed at the source.'),
							text: str('All of its text, as Markdown.'), text_from: nullable('`source` or `page`.'), picture_text: nullable('Words read in its picture.'),
							links: { type: 'array', items: { type: 'string' } }, highlights: { type: 'array', items: { $ref: '#/components/schemas/Highlight' } }
						}
					}]
				},
				Highlight: { type: 'object', properties: { id: str('`hl_…`'), object: { const: 'highlight' }, text: str('The words you highlighted.'), note: nullable('What you wrote beside it.'), created: nullable('When you made it.'), tags: { type: 'array', items: { type: 'string' } } } },
				Collection: { type: 'object', properties: { id: str('`col_…`'), object: { const: 'collection' }, source: str('Its source.'), name: str('Its name.'), item_count: int('Saves in it this token can see.') } },
				Connection: {
					type: 'object',
					properties: {
						id: str('`conn_<source>`'), object: { const: 'connection' }, source: str('The source.'), name: str('Its name.'),
						status: { type: 'string', enum: ['active', 'needs_sign_in', 'not_linked'] }, syncing: { type: 'boolean' }, item_count: int('Saves this token can see.'),
						private_item_count: int('Private saves, with consent only.'), highlight_count: int('Highlights.'), newest_saved_at: nullable('The newest save.'), last_synced_at: nullable('When it last synced.')
					}
				}
			}
		}
	};
}

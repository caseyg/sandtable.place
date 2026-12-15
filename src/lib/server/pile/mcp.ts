/**
 * Sandpile as an MCP server (https://modelcontextprotocol.io/), at `/mcp`: Streamable HTTP with JSON
 * answers and no session, one POST at a time. Its tools are the `/v1` reads in `v1.ts`, so an agent
 * sees exactly what the same token sees over HTTP. Sign-in is the same personal token, sent as
 * `Authorization: Bearer pile_…`; OAuth for connector directories comes later.
 */
import type { SourceBackend } from '../sources/access';
import type { TokenGrant } from './tokens';
import { saveForApp, type AppSaveEnv } from './app-saves';
import { ApiError, listCollections, listConnections, listItems, retrieveItem, search, similarTo, API_VERSION } from './v1';

export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;

export const MCP_HEADERS = {
	'cache-control': 'no-store',
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
	'access-control-allow-methods': 'POST, OPTIONS',
	'access-control-expose-headers': 'Mcp-Session-Id, WWW-Authenticate'
};

interface Tool {
	name: string;
	title: string;
	description: string;
	inputSchema: Record<string, unknown>;
	call(args: Record<string, unknown>): Promise<unknown>;
	/** Changes something: only offered to apps allowed to save. */
	writes?: boolean;
}

/** Where saves made through MCP are processed. */
export interface McpContext { env: AppSaveEnv; origin: string }

const params = (args: Record<string, unknown>, names: string[]) => {
	const out = new URLSearchParams();
	for (const name of names) {
		const value = args[name];
		if (typeof value === 'string' && value.trim()) out.set(name, value.trim());
		else if (typeof value === 'number' || typeof value === 'boolean') out.set(name, String(value));
	}
	return out;
};
const FILTER_PROPS = {
	source: { type: 'string', description: 'Only one source: arena, bluesky, mastodon, raindrop, readwise, websites, bookmarks or uploads.' },
	collection: { type: 'string', description: 'Only saves in this channel, collection, shelf or folder, by name.' },
	tag: { type: 'string' },
	saved_after: { type: 'string', description: 'A date, like 2026-12-01.' },
	saved_before: { type: 'string', description: 'A date, like 2026-12-01.' },
	limit: { type: 'integer', minimum: 1, maximum: 50 }
};

function tools(backend: SourceBackend, grant: TokenGrant, context?: McpContext): Tool[] {
	const reads: Tool[] = [
		{
			name: 'search', title: 'Search saves',
			description: 'Search everything the person saved (Are.na, Bluesky, Mastodon, Raindrop, Readwise, websites, bookmarks, uploads). mode "words" matches the words; "meaning" finds saves about them. Leave q out to list the newest saves.',
			inputSchema: { type: 'object', properties: { q: { type: 'string' }, mode: { type: 'string', enum: ['words', 'meaning'] }, ...FILTER_PROPS, cursor: { type: 'string', description: 'next_cursor from an earlier answer.' } } },
			call: (args) => {
				const asked = params(args, ['q', 'mode', 'source', 'collection', 'tag', 'saved_after', 'saved_before', 'limit', 'cursor']);
				return asked.get('q') ? search(backend, grant, asked) : listItems(backend, grant, asked);
			}
		},
		{
			name: 'get_item', title: 'Read a save',
			description: 'One save whole: its text as Markdown, highlights, notes and links. Long text comes in parts: call again with text_offset set to text_next_offset.',
			inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string', description: 'An item id (itm_…).' }, text_offset: { type: 'integer', minimum: 0 }, text_limit: { type: 'integer', minimum: 1, maximum: 100000 } } },
			call: (args) => retrieveItem(backend, grant, String(args.id ?? ''), params(args, ['text_offset', 'text_limit']))
		},
		{
			name: 'similar', title: 'Saves like this one',
			description: 'Saves most like one item, by the likeness of their words or picture.',
			inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string', description: 'An item id (itm_…).' }, source: FILTER_PROPS.source, limit: FILTER_PROPS.limit } },
			call: (args) => similarTo(backend, grant, String(args.id ?? ''), params(args, ['source', 'limit']))
		},
		{
			name: 'list_collections', title: 'List collections',
			description: 'The channels, collections, shelves and folders the saves are kept in, largest first.',
			inputSchema: { type: 'object', properties: { source: FILTER_PROPS.source } },
			call: (args) => listCollections(backend, grant, params(args, ['source']))
		},
		{
			name: 'list_connections', title: 'List connected services',
			description: 'Which services are linked, whether each is working, and how many saves each holds.',
			inputSchema: { type: 'object', properties: {} },
			call: () => listConnections(backend, grant)
		}
	];
	if (!context || !grant.scopes.includes('save') || !grant.appTag) return reads;
	return [...reads, {
		name: 'save', title: 'Save to this app’s collection', writes: true,
		description: `Saves a link or some text into "${grant.appName}", this app’s own private collection among the person’s saves, and answers what processing found: page text, screenshot, tags and an embedding.`,
		inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'A public https link.' }, text: { type: 'string', description: 'Text or Markdown to keep, instead of a link.' }, title: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } } },
		call: (args) => {
			const extra = { title: typeof args.title === 'string' ? args.title : undefined, tags: Array.isArray(args.tags) ? (args.tags as string[]) : undefined };
			const given = typeof args.url === 'string' ? { url: args.url, ...extra } : { text: String(args.text ?? ''), ...extra };
			return saveForApp(context.env, backend, grant, given, context.origin);
		}
	}];
}

type Id = string | number | null;

/** Answers one JSON-RPC message; a notification (no id) gets none. */
export async function answerMcp(backend: SourceBackend, grant: TokenGrant, message: unknown, context?: McpContext): Promise<Record<string, unknown> | undefined> {
	const request = message as { jsonrpc?: unknown; id?: Id; method?: unknown; params?: Record<string, unknown> } | null;
	const id = request && typeof request === 'object' && 'id' in request ? request.id ?? null : undefined;
	const error = (code: number, text: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } });
	if (!request || typeof request !== 'object' || request.jsonrpc !== '2.0' || typeof request.method !== 'string') return error(-32600, 'Invalid request');
	if (id === undefined) return undefined;
	const result = (value: unknown) => ({ jsonrpc: '2.0', id, result: value });
	const offered = tools(backend, grant, context);
	switch (request.method) {
		case 'initialize': {
			const asked = request.params?.protocolVersion;
			return result({
				protocolVersion: MCP_VERSIONS.find((version) => version === asked) ?? MCP_VERSIONS[0],
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: 'sandpile', title: 'Sandpile', version: API_VERSION },
				instructions: 'Sandpile holds everything this person saved across Are.na, Bluesky, Mastodon, Raindrop, Readwise and Reader, websites, browser bookmarks and uploads. Find saves with search, read one whole with get_item, and find related ones with similar.'
			});
		}
		case 'ping': return result({});
		case 'tools/list':
			return result({ tools: offered.map(({ call: _call, writes, ...tool }) => ({ ...tool, annotations: { readOnlyHint: !writes } })) });
		case 'tools/call': {
			const tool = offered.find((one) => one.name === request.params?.name);
			if (!tool) return error(-32602, 'Unknown tool');
			const args = request.params?.arguments;
			try {
				const answer = await tool.call(args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {});
				return result({ content: [{ type: 'text', text: JSON.stringify(answer) }], structuredContent: answer as Record<string, unknown> });
			} catch (failure) {
				// A tool's own failure is its answer, for the model to act on.
				const text = failure instanceof ApiError ? failure.message : 'Something went wrong reading the saves. Try again.';
				if (!(failure instanceof ApiError)) console.error(JSON.stringify({ event: 'mcp_tool_failed', tool: tool.name, message: String((failure as Error)?.message ?? failure).slice(0, 160) }));
				return result({ content: [{ type: 'text', text }], isError: true });
			}
		}
	}
	return error(-32601, 'Method not found');
}

/** The HTTP transport: POST one JSON-RPC message (or a batch of up to 20) and get JSON back. */
export async function serveMcp(request: Request, backend: SourceBackend, grant: TokenGrant, context?: McpContext): Promise<Response> {
	if (Number(request.headers.get('content-length')) > 1024 * 1024) return new Response('Too large', { status: 413, headers: MCP_HEADERS });
	let message: unknown;
	try { message = await request.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: MCP_HEADERS }); }
	const answers = Array.isArray(message)
		? (await Promise.all(message.slice(0, 20).map((one) => answerMcp(backend, grant, one, context)))).filter(Boolean)
		: await answerMcp(backend, grant, message, context);
	if (!answers || (Array.isArray(answers) && !answers.length)) return new Response(null, { status: 202, headers: MCP_HEADERS });
	return Response.json(answers, { headers: MCP_HEADERS });
}

/** What a client without a usable token is told. */
export function mcpUnauthorized(message: string, origin: string): Response {
	// RFC 9728: points an MCP client at "Sign in with Sandpile", so it can ask the person instead of wanting a pasted token.
	const challenge = `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read"`;
	return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message } }, { status: 401, headers: { ...MCP_HEADERS, 'www-authenticate': challenge } });
}

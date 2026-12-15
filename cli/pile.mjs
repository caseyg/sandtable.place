#!/usr/bin/env node
// @ts-nocheck: plain JavaScript, run by Node as it is.
// `pile`: Sandpile from a terminal. Node 20 or newer, nothing to install beside it.
//
//   pile login                 sign in with your browser (or: pile login --token pile_…)
//   pile items [words]         your saves, newest first
//   pile search <words>        search them (--meaning for search by meaning)
//   pile get <id>              one save whole, with its text and highlights
//   pile similar <id>          saves like it
//   pile collections           channels, collections, shelves and folders
//   pile connections           the services you've linked
//   pile export                everything, as JSON Lines, Markdown files or SQLite
//   pile try <url>             process one link, no account needed
//   pile api <path>            any /v1 path, as JSON
//   pile logout
//
// Output is a table on a terminal and JSON when piped or with --json.
// PILE_TOKEN and PILE_HOST override what `pile login` kept.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

export const VERSION = '0.1.0';
export const DEFAULT_HOST = 'https://pile.sandtable.place';

// ——— Arguments

/** `--name value`, `--name=value`, `--flag`, `-o file` and the words between them. */
export function parseArgs(argv) {
	const flags = {};
	const words = [];
	const BOOLEAN = new Set(['json', 'meaning', 'help', 'version', 'no-open', 'h', 'v']);
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--') { words.push(...argv.slice(i + 1)); break; }
		const long = /^--([a-z][a-z-]*)(?:=(.*))?$/.exec(arg);
		const short = /^-([a-z])$/.exec(arg);
		const name = long?.[1] ?? short?.[1];
		if (!name) { words.push(arg); continue; }
		if (long?.[2] !== undefined) flags[name] = long[2];
		else if (BOOLEAN.has(name) || i + 1 >= argv.length || argv[i + 1].startsWith('-')) flags[name] = true;
		else flags[name] = argv[++i];
	}
	return { command: words[0], words: words.slice(1), flags };
}

// ——— Where the sign-in is kept

export function configPath(env = process.env) {
	const base = env.XDG_CONFIG_HOME || (process.platform === 'win32' ? env.APPDATA || join(homedir(), 'AppData', 'Roaming') : join(homedir(), '.config'));
	return join(base, 'sandpile', 'config.json');
}
function readConfig() {
	try { return JSON.parse(readFileSync(configPath(), 'utf8')); } catch { return {}; }
}
function writeConfig(config) {
	const path = configPath();
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
	try { chmodSync(path, 0o600); } catch { /* not on this system */ }
}

export const hostOf = (flags, env = process.env, config = {}) => String(flags.host || env.PILE_HOST || config.host || DEFAULT_HOST).replace(/\/+$/, '');

// ——— Talking to the API

export class PileError extends Error {
	constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

async function answerOf(response) {
	const text = await response.text();
	let body = null;
	try { body = JSON.parse(text); } catch { /* not JSON */ }
	if (!response.ok) throw new PileError(body?.error?.message || body?.error_description || `${response.status} ${response.statusText}`, response.status, body?.error?.code || body?.error);
	return body ?? text;
}

/** A client for one host, refreshing a signed-in app token when it runs out. */
export function client({ host, token, refresh, onRefresh, fetcher = fetch }) {
	let current = token;
	async function call(path, init = {}) {
		const go = () => fetcher(`${host}${path}`, { ...init, headers: { 'user-agent': `pile/${VERSION}`, ...(current ? { authorization: `Bearer ${current}` } : {}), ...(init.headers ?? {}) } });
		let response = await go();
		if (response.status === 401 && refresh?.token && refresh.clientId) {
			const fresh = await refreshToken(host, refresh.clientId, refresh.token, fetcher).catch(() => null);
			if (fresh) {
				current = fresh.access_token;
				refresh.token = fresh.refresh_token;
				onRefresh?.(fresh);
				response = await go();
			}
		}
		return response;
	}
	return {
		call,
		get: async (path, query = {}) => answerOf(await call(`${path}${queryString(query)}`)),
		post: async (path, body) => answerOf(await call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
	};
}

export function queryString(query) {
	const params = new URLSearchParams();
	for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== false && value !== '') params.set(name, String(value));
	const text = params.toString();
	return text ? `?${text}` : '';
}

// ——— Signing in (OAuth 2.1 with PKCE and a loopback redirect, RFC 8252)

export function pkce() {
	const verifier = randomBytes(32).toString('base64url');
	const challenge = createHash('sha256').update(verifier).digest('base64url');
	return { verifier, challenge };
}

async function refreshToken(host, clientId, refresh, fetcher = fetch) {
	const response = await fetcher(`${host}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId }) });
	return answerOf(response);
}

function openBrowser(url) {
	const command = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
	try { spawn(command[0], command[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* print the link instead */ }
}

const PAGE = (title, line) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:18px system-ui;padding:3rem;background:#808080;color:white"><h1 style="margin:0 0 .5rem">${title}</h1><p>${line}</p>`;

/** Listens on 127.0.0.1 for the browser to come back with a code: `ready` gives the port, `code` the code. */
export function loopback(state, timeoutMs = 5 * 60_000) {
	const server = createServer();
	const ready = new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve(server.address().port));
	});
	const code = new Promise((resolve, reject) => {
		const timer = setTimeout(() => { server.close(); reject(new PileError('Nobody came back from the browser in 5 minutes.')); }, timeoutMs);
		server.on('request', (request, response) => {
			const url = new URL(request.url ?? '/', 'http://127.0.0.1');
			if (url.pathname !== '/callback') { response.writeHead(404).end(); return; }
			const ok = url.searchParams.get('state') === state && url.searchParams.has('code');
			response.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
			response.end(ok ? PAGE('You’re signed in', 'You can close this tab and go back to your terminal.') : PAGE('That didn’t work', 'Go back to your terminal and try again.'));
			clearTimeout(timer);
			server.close();
			if (ok) resolve(url.searchParams.get('code'));
			else reject(new PileError(url.searchParams.get('error') === 'access_denied' ? 'You said no, so nothing was signed in.' : 'Signing in didn’t work.'));
		});
	});
	return { ready, code };
}

async function login(flags, out) {
	const config = readConfig();
	const host = hostOf(flags, process.env, config);
	if (typeof flags.token === 'string') {
		if (!/^pile_[A-Za-z0-9_-]{20,}$/.test(flags.token)) throw new PileError('That doesn’t look like a Sandpile token. They start with pile_.');
		const api = client({ host, token: flags.token });
		await api.get('/v1/connections');
		writeConfig({ host, token: flags.token });
		out(`Signed in to ${host} with a personal token.`);
		return;
	}
	const state = randomBytes(16).toString('base64url');
	const back = loopback(state);
	const port = await back.ready;
	const redirect = `http://127.0.0.1:${port}/callback`;
	// One registration per host, kept; loopback ports may differ each time (RFC 8252).
	let clientId = config.host === host ? config.client_id : undefined;
	if (!clientId) {
		const registered = await answerOf(await fetch(`${host}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'pile (command line)', redirect_uris: ['http://127.0.0.1/callback'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }) }));
		clientId = registered.client_id;
	}
	const { verifier, challenge } = pkce();
	const authorize = `${host}/oauth/authorize${queryString({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state, scope: 'read', resource: `${host}/v1` })}`;
	out(`Opening your browser to sign in. If it doesn’t open, go to:\n\n  ${authorize}\n`);
	if (!flags['no-open']) openBrowser(authorize);
	const code = await back.code;
	const token = await answerOf(await fetch(`${host}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier }) }));
	writeConfig({ host, client_id: clientId, token: token.access_token, refresh_token: token.refresh_token });
	out(`Signed in to ${host}.`);
}

async function logout(flags, out) {
	const config = readConfig();
	const host = hostOf(flags, process.env, config);
	for (const token of [config.token, config.refresh_token]) {
		if (token && config.client_id) await fetch(`${host}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token, client_id: config.client_id }) }).catch(() => {});
	}
	if (existsSync(configPath())) rmSync(configPath());
	out(config.client_id ? 'Signed out, and the sign-in was revoked.' : 'Signed out here. A personal token still works until you revoke it at /account/developers.');
}

// ——— Showing answers

const clip = (text, width) => { const value = String(text ?? ''); return value.length > width ? `${value.slice(0, width - 1)}…` : value; };

/** A plain table that fits the terminal: the `flex` column (or the last) takes what the others leave. */
export function table(rows, columns, width = process.stdout.columns || 100) {
	if (!rows.length) return 'Nothing here.';
	const widths = columns.map((column) => Math.max(column.label.length, ...rows.map((row) => String(column.value(row) ?? '').length)));
	const flex = Math.max(0, columns.findIndex((column) => column.flex)) || columns.length - 1;
	const others = widths.reduce((sum, one, i) => (i === flex ? sum : sum + one), 0) + 2 * (columns.length - 1);
	widths[flex] = Math.max(12, Math.min(widths[flex], width - others));
	const line = (cells) => cells.map((cell, i) => (i === cells.length - 1 ? clip(cell, widths[i]) : clip(cell, widths[i]).padEnd(widths[i]))).join('  ').trimEnd();
	return [line(columns.map((column) => column.label)), ...rows.map((row) => line(columns.map((column) => String(column.value(row) ?? ''))))].join('\n');
}

const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
export const ITEM_COLUMNS = [
	{ label: 'SAVED', value: (item) => day(item.saved_at) },
	{ label: 'SOURCE', value: (item) => `${item.source}${item.private ? ' (private)' : ''}` },
	{ label: 'TITLE', value: (item) => item.title, flex: true },
	{ label: 'ID', value: (item) => item.id }
];

function showItem(item) {
	const lines = [item.title, item.url, ''];
	const facts = [['Source', `${item.source}${item.private ? ' (private)' : ''}`], ['Saved', day(item.saved_at)], ['Author', item.author], ['Tags', item.tags?.join(', ')], ['In', item.collections?.join(', ')], ['ID', item.id]];
	for (const [label, value] of facts) if (value) lines.push(`${label.padEnd(8)}${value}`);
	if (item.summary) lines.push('', item.summary);
	if (item.text) lines.push('', item.text.trim());
	if (item.text_next_offset) lines.push('', `(More text: pile get ${item.id} --text-offset ${item.text_next_offset})`);
	if (item.highlights?.length) {
		lines.push('', 'Highlights');
		for (const highlight of item.highlights) lines.push('', ...highlight.text.split('\n').map((line) => `  > ${line}`), ...(highlight.note ? [`  ${highlight.note}`] : []));
	}
	return lines.join('\n');
}

// ——— Commands

const HELP = `pile ${VERSION}: Sandpile from your terminal

  pile login [--token pile_…]       sign in with your browser, or with a token
  pile logout
  pile items [words] [--source s] [--tag t] [--collection c] [--limit n] [--cursor c]
  pile search <words> [--meaning] [--source s] [--limit n]
  pile get <id> [--text-offset n]
  pile similar <id> [--limit n]
  pile collections [--source s]
  pile connections
  pile export [--format jsonl|markdown|sql] [--source s] [-o file]
  pile try <url>                    process one link, no account needed
  pile api <path>                   any /v1 path, as JSON

Every command takes --json, and --host (default ${DEFAULT_HOST}).
PILE_TOKEN and PILE_HOST work in place of pile login.
Docs: ${DEFAULT_HOST}/docs`;

export async function run(argv, { out = (text) => process.stdout.write(`${text}\n`), isTTY = !!process.stdout.isTTY, env = process.env, fetcher = fetch } = {}) {
	const { command, words, flags } = parseArgs(argv);
	if (flags.version || flags.v) return out(VERSION);
	if (!command || flags.help || flags.h || command === 'help') return out(HELP);
	if (command === 'login') return login(flags, out);
	if (command === 'logout') return logout(flags, out);

	const config = readConfig();
	const host = hostOf(flags, env, config);
	const token = env.PILE_TOKEN || (config.host === host || !config.host ? config.token : undefined);
	const refresh = !env.PILE_TOKEN && config.refresh_token ? { token: config.refresh_token, clientId: config.client_id } : undefined;
	const api = client({ host, token, refresh, fetcher, onRefresh: (fresh) => writeConfig({ ...config, token: fresh.access_token, refresh_token: fresh.refresh_token }) });
	const asJson = flags.json === true || !isTTY;
	const show = (answer, render) => out(asJson ? JSON.stringify(answer, null, 2) : render(answer));
	const need = (value, what) => { if (!value) throw new PileError(`Say which ${what}. Try pile help.`); return value; };
	if (!token && !['try', 'api'].includes(command)) throw new PileError('You’re not signed in. Run pile login, or set PILE_TOKEN.');
	const more = (list) => (list.has_more ? `\n\nMore: add --cursor ${list.next_cursor}` : '');

	switch (command) {
		case 'items':
		case 'ls': {
			const list = await api.get('/v1/items', { q: words.join(' '), source: flags.source, kind: flags.kind, tag: flags.tag, collection: flags.collection, limit: flags.limit, cursor: flags.cursor });
			return show(list, () => `${table(list.data, ITEM_COLUMNS)}${more(list)}`);
		}
		case 'search': {
			const list = await api.get('/v1/search', { q: need(words.join(' '), 'words to search for'), mode: flags.meaning ? 'meaning' : undefined, source: flags.source, limit: flags.limit, cursor: flags.cursor });
			return show(list, () => `${table(list.data, ITEM_COLUMNS)}${more(list)}`);
		}
		case 'get':
		case 'show':
			return show(await api.get(`/v1/items/${encodeURIComponent(need(words[0], 'save, by its itm_ id'))}`, { text_offset: flags['text-offset'], text_limit: flags['text-limit'] }), showItem);
		case 'similar': {
			const list = await api.get(`/v1/items/${encodeURIComponent(need(words[0], 'save, by its itm_ id'))}/similar`, { limit: flags.limit, source: flags.source });
			return show(list, () => table(list.data, [{ label: 'LIKE', value: (item) => (item.score ?? 0).toFixed(2) }, ...ITEM_COLUMNS]));
		}
		case 'collections': {
			const list = await api.get('/v1/collections', { source: flags.source });
			return show(list, () => table(list.data, [{ label: 'SOURCE', value: (one) => one.source }, { label: 'SAVES', value: (one) => one.item_count }, { label: 'NAME', value: (one) => one.name }]));
		}
		case 'connections': {
			const list = await api.get('/v1/connections');
			return show(list, () => table(list.data, [{ label: 'SOURCE', value: (one) => one.name }, { label: 'STATUS', value: (one) => (one.syncing ? 'syncing' : one.status.replaceAll('_', ' ')) }, { label: 'SAVES', value: (one) => one.item_count }, { label: 'NEWEST', value: (one) => day(one.newest_saved_at) }]));
		}
		case 'export': {
			const format = flags.format ?? 'jsonl';
			const response = await api.call(`/v1/export${queryString({ format, source: flags.source })}`);
			if (!response.ok) await answerOf(response);
			const named = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? `sandpile.${format === 'markdown' ? 'zip' : format}`;
			const file = typeof flags.o === 'string' ? flags.o : typeof flags.output === 'string' ? flags.output : named;
			if (file === '-') { await pipeline(Readable.fromWeb(response.body), process.stdout); return; }
			await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
			return out(`Saved ${file}.`);
		}
		case 'try': {
			const url = need(words[0], 'link');
			const result = await api.post('/v1/try', { url });
			return show(result, (one) => [`${one.title}`, one.url, '', `${one.words} words · ${one.tags?.length ? one.tags.join(', ') : 'no tags'} · ${one.embedding ? `${one.embedding.dimensions}-number vector` : 'no vector'}`, '', clip(one.text?.trim(), 600), '', one.starter_key?.key ? `Starter key, good for ${one.starter_key.remaining} more today: ${one.starter_key.key}\nClaim it to keep it (the key stays the same): ${one.claim_url}` : `Starter requests left: ${one.starter_key?.remaining ?? 0}`].join('\n'));
		}
		case 'api': {
			const path = need(words[0], 'path, like /v1/items');
			return out(JSON.stringify(await api.get(path.startsWith('/') ? path : `/${path}`), null, 2));
		}
		default:
			throw new PileError(`There’s no pile ${command}. Try pile help.`);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	run(process.argv.slice(2)).catch((error) => {
		process.stderr.write(`pile: ${error instanceof PileError ? error.message : error?.message ?? error}\n`);
		process.exit(error?.status === 401 ? 2 : 1);
	});
}

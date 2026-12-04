/**
 * Reorganizing a section of a mind map: the notes selected, and the tree they make, are shown to a
 * text model, which answers with them set out again as an outline, under a few new headings where
 * no note names a subject. Casey, 2026-12-04: a call's map hung each point under whatever was said
 * just before it; "select a section and have inference re-organize the nodes into a more logical
 * structure".
 *
 * Only the tree changes: which note hangs from which, and headings added. No note's words are
 * rewritten and none is removed, so the canvas can take it in as one change to undo.
 *
 * Shared by the Worker (`server/reorganize.ts`, which asks the model) and the canvas
 * (`components/tables/canvas/reorganize.ts`, which reads the selection and applies the answer).
 */

/** The most notes sent at once: about 12 tokens a note come back, and an answer past a few thousand tokens is slow and cut off. */
export const REORGANIZE_MAX = 160;
/** Words of a note shown to the model. */
const NOTE_WORDS = 160;
/** Headings the model may add, at most. */
const HEADINGS_MAX = 12;

export const REORGANIZE_PATH = '/api/tables/reorganize';

export interface ReorganizeNote {
	/** Its id on the table. */
	id: string;
	text: string;
}

/** What the canvas sends: the notes, in reading order, and which hangs from which among them. */
export interface ReorganizeRequest {
	notes: ReorganizeNote[];
	links: { from: string; to: string }[];
}

/**
 * The section as the model set it out, in outline order: every note once, `under` the note or
 * heading it now hangs from (null at the top). A heading added has an id of its own (`new1`…) and
 * its words.
 */
export interface ReorganizeLine {
	id: string;
	under: string | null;
	/** A heading added: its words. Unset for a note that was already there. */
	text?: string;
}

export interface ReorganizeAnswer {
	lines: ReorganizeLine[];
	usage?: { provider: string; model: string; input: number; output: number; usd: number };
}

const words = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const ID = /^[\w-]{1,64}$/;

/** A request as sent from a browser: notes with ids and words, links between them; null when there is nothing to reorganize. */
export function cleanReorganize(body: unknown): ReorganizeRequest | null {
	if (!body || typeof body !== 'object') return null;
	const data = body as { notes?: unknown; links?: unknown };
	const seen = new Set<string>();
	const notes = (Array.isArray(data.notes) ? data.notes : []).flatMap((note): ReorganizeNote[] => {
		const id = typeof note?.id === 'string' ? note.id.replace(/^shape:/, '') : '';
		const text = words(note?.text).slice(0, 2000);
		if (!ID.test(id) || !text || seen.has(id)) return [];
		seen.add(id);
		return [{ id, text }];
	}).slice(0, REORGANIZE_MAX);
	if (notes.length < 2) return null;
	const kept = new Set(notes.map((note) => note.id));
	const links: { from: string; to: string }[] = [];
	for (const link of Array.isArray(data.links) ? data.links : []) {
		const from = typeof link?.from === 'string' ? link.from.replace(/^shape:/, '') : '', to = typeof link?.to === 'string' ? link.to.replace(/^shape:/, '') : '';
		// A note hangs from one other: a second line to it, or one that would close a loop, is left out.
		if (!kept.has(from) || !kept.has(to) || from === to || links.some((one) => one.to === to) || loops(links, { from, to })) continue;
		links.push({ from, to });
	}
	return { notes, links };
}

/** Whether following `from` upward from a link comes back round to its own `to`. */
function loops(links: { from: string; to: string }[], link: { from: string; to: string }): boolean {
	const up = new Map(links.map((one) => [one.to, one.from]));
	let at: string | undefined = link.from;
	for (let steps = 0; at && steps <= links.length; steps++) {
		if (at === link.to) return true;
		at = up.get(at);
	}
	return false;
}

/** The section as the model reads it: an outline, a line per note, ids `n1`… in reading order. Answers the outline and the short ids. */
export function sectionOutline(request: ReorganizeRequest): { outline: string; ids: Map<string, string> } {
	const under = new Map(request.links.map((link) => [link.to, link.from]));
	const order = new Map(request.notes.map((note, index) => [note.id, index]));
	const children = new Map<string, string[]>();
	for (const note of request.notes) {
		const parent = under.get(note.id);
		if (parent) children.set(parent, [...(children.get(parent) ?? []), note.id]);
	}
	const text = new Map(request.notes.map((note) => [note.id, note.text]));
	const ids = new Map<string, string>();
	const lines: string[] = [];
	const walk = (id: string, depth: number) => {
		if (ids.has(id)) return;
		const short = `n${ids.size + 1}`;
		ids.set(short, id);
		lines.push(`${'  '.repeat(depth)}- ${short}: ${text.get(id)!.slice(0, NOTE_WORDS)}`);
		for (const child of (children.get(id) ?? []).sort((a, b) => order.get(a)! - order.get(b)!)) walk(child, depth + 1);
	};
	for (const note of request.notes) if (!under.has(note.id)) walk(note.id, 0);
	return { outline: lines.join('\n'), ids };
}

/**
 * The question. Tried on Workers AI's Llama 3.3 with the Infrastructure WG branch of Casey's call
 * (85 notes), 2026-12-04: asked only to tidy, it gave the outline back almost unchanged; asked to
 * decide a few main subjects first and gather every note under one, it merged the meeting schedule
 * notes and put the Kanban notes together.
 */
export const REORGANIZE_SYSTEM = `You are an editor tidying a mind map of notes taken live during a meeting or talk. Notes taken live are badly structured: a point is hung under whatever was said just before it, one subject is split across several branches, small details sit at the top level, and related points never meet. Your job is to restructure it the way a careful note-taker would afterwards.

You are given the part to restructure: a line per note, its id and words, indented under the note it hangs from now.

How to restructure:
1. Decide the few main subjects (usually three to seven) this part covers: the topics discussed, or in introductions the people. Each becomes a top-level branch, under the top note if there is one. A main subject is an existing note that names it where there is one, or else a new heading.
2. Gather every note under the subject it is about, wherever it was said: notes about one subject in different branches are brought together, and a note that sits under something it isn't about moves. Within a subject, put each note under the note it is a detail, reason, example, step or part of.
3. General above specific.
Change the structure substantially when it helps; leave a branch as it is only when it is already right.

Reply with the new outline and nothing else: a line per note, "- <id>: <its words>", indented two spaces per level. Use every id exactly once, as listed, and never change a note's words. A new heading is a line "- +: <heading, one to four words, sentence case>" that gathers two or more branches that were apart; never wrap a single branch in a heading, and never add one that says the same as a note. If one note is at the top of the part, it stays at the top.`;

export function reorganizePrompt(request: ReorganizeRequest): { system: string; user: string; ids: Map<string, string> } {
	const { outline, ids } = sectionOutline(request);
	return { system: REORGANIZE_SYSTEM, user: `The part to restructure:\n${outline}`, ids };
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The model's outline read back as lines for the canvas, every note of the request once. Whatever
 * can't be trusted is mended rather than refused:
 * - an id not listed is skipped, and one given twice counts where it first came;
 * - a note left out goes back under what it hung from (if that is placed), or at the end, top level;
 * - a heading with fewer than two notes under it goes, what was under it moving up;
 * - a heading over a note that says the same ("Project overview" over "Project overview") gives way
 *   to that note, which takes the heading's place and the rest of what was under it;
 * - a part with one note at the top keeps it there, everything else under it.
 * Null when nothing in the reply reads as an outline of these notes.
 */
export function parseReorganize(reply: string, request: ReorganizeRequest, ids: Map<string, string>): ReorganizeLine[] | null {
	type Node = { id: string; text?: string; children: Node[] };
	const top: Node[] = [];
	const stack: { indent: number; node: Node }[] = [];
	const placed = new Set<string>();
	let headings = 0;
	for (const raw of reply.replace(/\r/g, '').split('\n')) {
		const match = /^(\s*)(?:[-*•]|\d+[.)])\s+(.*)$/.exec(raw.replace(/\t/g, '    '));
		if (!match) continue;
		const indent = match[1].length;
		const body = match[2].replace(/\*\*/g, '').trim();
		let node: Node | undefined;
		const added = /^\+\s*:?\s*(.+)$/.exec(body);
		if (added) {
			const text = capital(words(added[1]).replace(/[.:]$/, '')).slice(0, 60);
			if (text && headings < HEADINGS_MAX) node = { id: `new${++headings}`, text, children: [] };
		} else {
			const id = /^\[?(n\d+)\]?\b/i.exec(body)?.[1]?.toLowerCase() ?? (/^(\d+)\b/.exec(body) ? `n${/^(\d+)/.exec(body)![1]}` : '');
			const real = ids.get(id);
			if (real && !placed.has(real)) { placed.add(real); node = { id: real, children: [] }; }
		}
		while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
		if (!node) continue;
		const parent = stack[stack.length - 1]?.node;
		(parent ? parent.children : top).push(node);
		stack.push({ indent, node });
	}
	if (placed.size < Math.min(2, request.notes.length)) return null;
	// Headings with too little under them go; those that say what a note under them says give way to it.
	const text = new Map(request.notes.map((note) => [note.id, note.text]));
	const tidy = (nodes: Node[]): Node[] => nodes.flatMap((node) => {
		node.children = tidy(node.children);
		if (node.text === undefined) return [node];
		if (node.children.length < 2) return node.children;
		const name = letters(node.text);
		const same = node.children.find((child) => {
			if (child.text !== undefined) return false;
			const own = letters(text.get(child.id) ?? '');
			// The heading says no more than the note, or the note says nearly all the heading does: "AI feelings" under "AI attitudes & feelings", not "Tech access" under "Contributions, empowerment & tech access".
			return own.length > 0 && own.length <= 6 && (name.every((word) => own.includes(word)) || (own.every((word) => name.includes(word)) && own.length >= name.length - 1));
		});
		if (!same) return [node];
		same.children = [...same.children, ...node.children.filter((child) => child !== same)];
		return [same];
	});
	const tree = tidy(top);
	// Notes the model left out: back under what they hung from, once that is placed, or at the end.
	const was = new Map(request.links.map((link) => [link.to, link.from]));
	const index = new Map<string, Node>();
	const remember = (nodes: Node[]) => { for (const node of nodes) { index.set(node.id, node); remember(node.children); } };
	remember(tree);
	let missing = request.notes.filter((note) => !index.has(note.id));
	while (missing.length) {
		const next = missing.find((note) => { const parent = was.get(note.id); return !parent || index.has(parent) || !missing.some((one) => one.id === parent); }) ?? missing[0];
		const node: Node = { id: next.id, children: [] };
		const parent = was.get(next.id);
		(parent && index.get(parent) ? index.get(parent)!.children : tree).push(node);
		index.set(next.id, node);
		missing = missing.filter((one) => one !== next);
	}
	// A part with one note at the top keeps it there (the model was told so, and gpt-oss once put headings above it): all else hangs from it.
	const was_top = request.notes.filter((note) => !was.has(note.id));
	if (was_top.length === 1) {
		const head = index.get(was_top[0].id)!;
		const unhook = (nodes: Node[]) => { const at = nodes.indexOf(head); if (at >= 0) nodes.splice(at, 1); for (const node of nodes) unhook(node.children); };
		unhook(tree);
		head.children = [...head.children, ...tree];
		tree.splice(0, tree.length, head);
	}
	const lines: ReorganizeLine[] = [];
	const flatten = (nodes: Node[], under: string | null) => {
		for (const node of nodes) {
			lines.push({ id: node.id, under, ...(node.text !== undefined ? { text: node.text } : {}) });
			flatten(node.children, node.id);
		}
	};
	flatten(tree, null);
	return lines;
}

/** Whether an answer changes anything: a heading added, or a note hanging from something else. */
export function reorganizeChanges(request: ReorganizeRequest, lines: ReorganizeLine[]): boolean {
	const was = new Map(request.links.map((link) => [link.to, link.from]));
	return lines.some((line) => line.text !== undefined || (was.get(line.id) ?? null) !== line.under);
}

/** Asks the Worker to reorganize a section (`POST REORGANIZE_PATH?table=`); throws, in words to show, when it can't. */
export function sectionReorganizer(csrf: () => string | Promise<string>, path: string) {
	return async (request: ReorganizeRequest, signal?: AbortSignal): Promise<ReorganizeAnswer> => {
		const response = await fetch(path, { method: 'POST', credentials: 'same-origin', signal, headers: { 'content-type': 'application/json', 'x-csrf-token': await csrf() }, body: JSON.stringify(request) });
		if (response.status === 403) throw new Error('Reorganizing notes is off for you or for someone on this table. It can be turned on under AI on your account page.');
		const body = (await response.json().catch(() => null)) as (ReorganizeAnswer & { error?: string }) | null;
		if (!response.ok || !Array.isArray(body?.lines)) throw new Error(body?.error || 'The notes couldn’t be reorganized just now.');
		return body;
	};
}

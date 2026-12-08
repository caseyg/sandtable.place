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

/**
 * The most notes in one question to the model. Each note comes back as a line of about a dozen
 * tokens, after the model has thought about the lot: past a hundred and fifty or so the answer
 * takes over a minute and is apt to be cut off or drop notes (the whole of Casey's call, 370 notes
 * in one question, hadn't answered after a minute, 2026-12-04). More than this is reorganized in
 * parts (`reorganizeParts`): the trees sorted by subject first, then each subject on its own.
 */
export const REORGANIZE_MAX = 160;
/** The most notes read for a whole table, or a selection, reorganized in parts. */
export const REORGANIZE_TABLE_MAX = 4000;
/** The most trees sorted by subject in one question. */
export const SORT_MAX = 200;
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
	return async (request: ReorganizeRequest, signal?: AbortSignal, revise?: Revise): Promise<ReorganizeAnswer> => {
		const response = await fetch(path, { method: 'POST', credentials: 'same-origin', signal, headers: { 'content-type': 'application/json', 'x-csrf-token': await csrf() }, body: JSON.stringify({ ...request, ...(revise ? { revise } : {}) }) });
		if (response.status === 403) throw new Error('Reorganizing notes is off for you or for someone on this table. It can be turned on under AI on your account page.');
		const body = (await response.json().catch(() => null)) as (ReorganizeAnswer & { error?: string }) | null;
		if (!response.ok || !Array.isArray(body?.lines)) throw new Error(body?.error || 'The notes couldn’t be reorganized just now.');
		return body;
	};
}

/*
 * In parts. A whole table, or a selection of more notes than one question takes, is reorganized in
 * two steps, each shown on the canvas as soon as it lands, so the notes can be watched moving:
 * 1. Its trees are sorted by subject: the model sees each tree's top note and the first notes
 *    under it (not every note, so this is quick however big the table), and answers subjects with
 *    the trees about each. The trees move under a heading for each subject at once.
 * 2. Each subject is then reorganized as a part of its own (`reorganizePrompt`), two at a time,
 *    a subject too big for one question split by its branches.
 * Tried on Casey's call (24 trees, 370 notes), 2026-12-04: gpt-oss sorted the trees into six
 * subjects in about half a minute, the largest of them 141 notes.
 */

/** A tree as it is shown to be sorted: its top note's id and words, how many notes it holds, and the words of the first notes under it. */
export interface SortTree {
	id: string;
	text: string;
	size: number;
	under: string[];
}

/** Trees about one subject, in reading order; `heading` names the subject, when it gathers two trees or more. */
export interface SortGroup {
	heading?: string;
	trees: string[];
}

/** Notes under each note, in the request's order, and which note each hangs from. */
function treeIndex(request: ReorganizeRequest) {
	const up = new Map(request.links.map((link) => [link.to, link.from]));
	const below = new Map<string, string[]>();
	for (const note of request.notes) {
		const parent = up.get(note.id);
		if (parent) below.set(parent, [...(below.get(parent) ?? []), note.id]);
	}
	/** A note and all that hangs from it, top first. */
	const subtree = (id: string): string[] => {
		const out: string[] = [];
		const stack = [id];
		while (stack.length) {
			const at = stack.pop()!;
			out.push(at);
			stack.push(...[...(below.get(at) ?? [])].reverse());
		}
		return out;
	};
	const tops = request.notes.filter((note) => !up.has(note.id)).map((note) => note.id);
	return { up, below, subtree, tops };
}

/** The part's trees, in reading order, as they are shown to be sorted. */
export function treesOf(request: ReorganizeRequest): SortTree[] {
	const { below, subtree, tops } = treeIndex(request);
	const text = new Map(request.notes.map((note) => [note.id, note.text]));
	return tops.map((id) => ({ id, text: text.get(id)!.slice(0, 120), size: subtree(id).length, under: (below.get(id) ?? []).slice(0, 8).map((child) => text.get(child)!.slice(0, 80)) }));
}

/** Trees to sort as sent from a browser; null with fewer than two. */
export function cleanSort(body: unknown): SortTree[] | null {
	const data = body as { trees?: unknown } | null;
	if (!data || typeof data !== 'object' || !Array.isArray(data.trees)) return null;
	const seen = new Set<string>();
	const trees = data.trees.flatMap((tree): SortTree[] => {
		const id = typeof tree?.id === 'string' ? tree.id.replace(/^shape:/, '') : '';
		const text = words(tree?.text).slice(0, 200);
		if (!ID.test(id) || !text || seen.has(id)) return [];
		seen.add(id);
		const size = Math.min(REORGANIZE_TABLE_MAX, Math.max(1, Math.floor(Number(tree?.size) || 1)));
		const under = (Array.isArray(tree?.under) ? tree.under : []).map(words).filter(Boolean).slice(0, 8).map((line: string) => line.slice(0, 120));
		return [{ id, text, size, under }];
	}).slice(0, SORT_MAX);
	return trees.length >= 2 ? trees : null;
}

/** The question for sorting. Tried with gpt-oss on Casey's call, 2026-12-04: six subjects, people's introductions together, the AI talk together. */
export const SORT_SYSTEM = `You are an editor tidying a mind map of notes taken live during a meeting or talk. Notes taken live are badly structured: one subject ends up split across several trees, and trees about different subjects sit side by side in the order they were said. Your job is to sort the trees by subject, the way a careful note-taker would afterwards.

You are given the trees: each tree's id and its top note, with the first notes under it.

Decide the main subjects (usually three to eight) the trees cover: the topics discussed, or in introductions the people. Then reply with the subjects and nothing else, one line per subject, "- +: <subject, one to four words, sentence case>", and under it, indented two spaces, a line "- <tree id>" for each tree about that subject, in the order they should be read. Use every tree id exactly once. A tree whose top note already names its subject and stands alone goes at the top level, "- <tree id>", without a subject line. Put the subjects in a sensible reading order.`;

export function sortPrompt(trees: SortTree[]): { system: string; user: string; ids: Map<string, string> } {
	const ids = new Map(trees.map((tree, index) => [`t${index + 1}`, tree.id]));
	const lines = trees.map((tree, index) => [`- t${index + 1} (${tree.size} ${tree.size === 1 ? 'note' : 'notes'}): ${tree.text}`, ...tree.under.map((line) => `  - ${line}`)].join('\n'));
	return { system: SORT_SYSTEM, user: `The trees:\n${lines.join('\n')}`, ids };
}

/** The model's subjects read back: every tree once, those left out each on its own at the end, a subject over one tree without its heading. Null when nothing reads as sorted trees. */
export function parseSort(reply: string, trees: SortTree[], ids: Map<string, string>): SortGroup[] | null {
	const groups: SortGroup[] = [];
	const placed = new Set<string>();
	let heading: { indent: number; group: SortGroup } | undefined;
	for (const raw of reply.replace(/\r/g, '').split('\n')) {
		const match = /^(\s*)(?:[-*•]|\d+[.)])\s+(.*)$/.exec(raw.replace(/\t/g, '    '));
		if (!match) continue;
		const indent = match[1].length;
		const body = match[2].replace(/\*\*/g, '').trim();
		const added = /^\+\s*:?\s*(.+)$/.exec(body);
		if (heading && indent <= heading.indent) heading = undefined;
		if (added) {
			const text = capital(words(added[1]).replace(/[.:]$/, '')).slice(0, 60);
			if (!text) continue;
			heading = { indent, group: { heading: text, trees: [] } };
			groups.push(heading.group);
			continue;
		}
		const id = /^\[?(t\d+)\]?\b/i.exec(body)?.[1]?.toLowerCase() ?? (/^(\d+)\b/.exec(body) ? `t${/^(\d+)/.exec(body)![1]}` : '');
		const real = ids.get(id);
		if (!real || placed.has(real)) continue;
		placed.add(real);
		if (heading) heading.group.trees.push(real);
		else groups.push({ trees: [real] });
	}
	if (placed.size < 2) return null;
	for (const tree of trees) if (!placed.has(tree.id)) groups.push({ trees: [tree.id] });
	return groups.flatMap((group) => (!group.trees.length ? [] : group.trees.length === 1 ? [{ trees: group.trees }] : [group]));
}

/**
 * The part with its trees gathered under the subjects they were sorted into, as an outline for the
 * canvas: only the trees' top notes move, under a heading for each subject (or under the tree that
 * already names it, as `parseReorganize` mends).
 */
export function groupedLines(request: ReorganizeRequest, groups: SortGroup[]): ReorganizeLine[] | null {
	const { outline, ids } = sectionOutline(request);
	const blocks = new Map<string, string[]>();
	let at: string[] = [];
	for (const line of outline.split('\n')) {
		if (!line.startsWith(' ')) blocks.set(ids.get(/^- (n\d+)/.exec(line)![1])!, (at = []));
		at.push(line);
	}
	const reply = groups.flatMap((group) => {
		const lines = group.trees.flatMap((id) => blocks.get(id) ?? []);
		return group.heading && group.trees.length > 1 ? [`- +: ${group.heading}`, ...lines.map((line) => `  ${line}`)] : lines;
	});
	return parseReorganize(reply.join('\n'), request, ids);
}

/** A part of the request: these notes, and the links among them. */
function partWith(request: ReorganizeRequest, ids: string[]): ReorganizeRequest {
	const kept = new Set(ids);
	return { notes: request.notes.filter((note) => kept.has(note.id)), links: request.links.filter((link) => kept.has(link.from) && kept.has(link.to)) };
}

/**
 * A tree (or trees) too big for one question, split into parts that each are not: its top note
 * with as many of its branches as fit, a branch too big on its own split the same way under its
 * own top note. Each part keeps what it hangs from; the parts are asked about one after another.
 */
export function splitPart(request: ReorganizeRequest, max = REORGANIZE_MAX): ReorganizeRequest[] {
	if (request.notes.length <= max) return [request];
	const { below, subtree, tops } = treeIndex(request);
	const parts: string[][] = [];
	const pack = (head: string | null, branches: string[]) => {
		const room = max - (head ? 1 : 0);
		let batch: string[] = [];
		const flush = () => {
			if (batch.length) parts.push(head ? [head, ...batch] : batch);
			batch = [];
		};
		for (const branch of branches) {
			const ids = subtree(branch);
			if (ids.length > room) {
				flush();
				pack(branch, below.get(branch) ?? []);
				continue;
			}
			if (batch.length + ids.length > room) flush();
			batch.push(...ids);
		}
		flush();
	};
	if (tops.length === 1) pack(tops[0], below.get(tops[0]) ?? []);
	else pack(null, tops);
	return parts.filter((ids) => ids.length >= 2).map((ids) => partWith(request, ids));
}

/** What a run in parts needs of the canvas and the Worker. */
export interface PartsRun {
	sort(trees: SortTree[], signal?: AbortSignal): Promise<SortGroup[]>;
	ask(request: ReorganizeRequest, signal?: AbortSignal): Promise<ReorganizeAnswer>;
	/** The outline applied on the canvas (`first`: the run's first change, which Undo goes back to); the headings made, or null when the notes changed meanwhile. */
	apply(request: ReorganizeRequest, lines: ReorganizeLine[], first: boolean): string[] | null;
	/** The tree under a note, as it is on the canvas now. */
	read(id: string): ReorganizeRequest | null;
	/** How far it has got: sorting, or `done` of `parts` subjects asked about. */
	progress(said: { stage: 'sorting' | 'parts'; done: number; parts: number; subjects: number }): void;
	signal?: AbortSignal;
}

export interface PartsResult {
	/** Whether anything on the canvas changed. */
	changed: boolean;
	headings: number;
	parts: number;
	/** Parts the model couldn't answer, or whose notes changed meanwhile: left as they were. */
	failed: number;
	subjects: number;
}

/** Parts asked about at once: the canvas changes as each lands, and the Worker isn't asked too much at a time. */
const AT_ONCE = 2;

/** What the first step left: the trees under their subjects, and what to reorganize next (each subject's top note, or each tree's). */
export interface SortedParts {
	groups: SortGroup[];
	tops: string[];
	changed: boolean;
	headings: number;
	subjects: number;
}

/** The first step: the trees sorted by subject and moved under their headings on the canvas (`run.apply` with `first`). */
export async function sortParts(request: ReorganizeRequest, run: Pick<PartsRun, 'sort' | 'apply' | 'progress' | 'signal'>): Promise<SortedParts> {
	const trees = treesOf(request);
	const sorted: SortedParts = { groups: trees.map((tree) => ({ trees: [tree.id] })), tops: trees.map((tree) => tree.id), changed: false, headings: 0, subjects: trees.length };
	if (trees.length < 2) return sorted;
	run.progress({ stage: 'sorting', done: 0, parts: 0, subjects: 0 });
	const groups = [...(await run.sort(trees.slice(0, SORT_MAX), run.signal)), ...trees.slice(SORT_MAX).map((tree) => ({ trees: [tree.id] }))];
	run.signal?.throwIfAborted();
	sorted.groups = groups;
	sorted.subjects = groups.length;
	const lines = groupedLines(request, groups);
	if (!lines || !reorganizeChanges(request, lines)) return sorted;
	const made = run.apply(request, lines, true);
	if (!made) throw new Error('Some of those notes changed meanwhile, so nothing was moved. Try again.');
	const named = new Map(lines.filter((line) => line.text !== undefined).map((line, index) => [line.id, made[index]]));
	sorted.tops = lines.filter((line) => line.under === null).map((line) => named.get(line.id) ?? line.id);
	sorted.changed = true;
	sorted.headings = made.length;
	return sorted;
}

/** The second step: each subject reorganized on its own, two at a time, the biggest split, each applied as it lands. */
export async function reorganizeEach(tops: string[], run: PartsRun, first = true): Promise<PartsResult> {
	const result: PartsResult = { changed: false, headings: 0, parts: 0, failed: 0, subjects: 0 };
	// Each subject read again from the canvas when its turn comes.
	const subjects = tops.map((id) => ({ id, size: run.read(id)?.notes.length ?? 0 })).filter((one) => one.size >= 2);
	result.subjects = subjects.length;
	result.parts = subjects.reduce((sum, one) => sum + Math.ceil(one.size / REORGANIZE_MAX), 0);
	let done = 0;
	run.progress({ stage: 'parts', done, parts: result.parts, subjects: result.subjects });
	const queue = [...subjects];
	const worker = async () => {
		for (let subject = queue.shift(); subject; subject = queue.shift()) {
			const now = run.read(subject.id);
			const parts = now ? splitPart(now) : [];
			// A subject split more ways than counted: the count grows to match.
			result.parts += Math.max(0, parts.length - Math.ceil(subject.size / REORGANIZE_MAX));
			for (const part of parts) {
				run.signal?.throwIfAborted();
				try {
					const answer = await run.ask(part, run.signal);
					run.signal?.throwIfAborted();
					if (reorganizeChanges(part, answer.lines)) {
						const made = run.apply(part, answer.lines, first && !result.changed);
						if (made) {
							result.changed = true;
							result.headings += made.length;
						} else result.failed++;
					}
				} catch (error) {
					if (run.signal?.aborted) throw error;
					result.failed++;
				}
				run.progress({ stage: 'parts', done: ++done, parts: Math.max(result.parts, done), subjects: result.subjects });
			}
		}
	};
	await Promise.all(Array.from({ length: AT_ONCE }, worker));
	result.parts = Math.max(result.parts, done);
	return result;
}

/** Reorganizes more notes than one question takes, in parts, each applied as it lands (see above): both steps, one after the other. */
export async function reorganizeParts(request: ReorganizeRequest, run: PartsRun): Promise<PartsResult> {
	const sorted = await sortParts(request, run);
	const result = await reorganizeEach(sorted.tops, run, !sorted.changed);
	return { ...result, changed: result.changed || sorted.changed, headings: result.headings + sorted.headings };
}

/*
 * Asking again. Casey, 2026-12-04: "after it thinks for a minute, you can give feedback and maybe
 * even see a preview". What the model answered is shown on the canvas, to keep, undo, or say what
 * to change: then it is undone and the model asked again, with its last answer and what was said.
 */

/** What was said about the last answer, and that answer: an outline's lines, or the trees' subjects. */
export interface Revise {
	feedback: string;
	previous?: ReorganizeLine[] | SortGroup[];
}

/** Feedback as sent from a browser: a sentence or a few, and the answer it is about. */
export function cleanRevise(body: unknown): Revise | undefined {
	const data = (body as { revise?: unknown } | null)?.revise as { feedback?: unknown; previous?: unknown } | undefined;
	const feedback = words(data?.feedback).slice(0, 600);
	if (!feedback) return undefined;
	const previous = Array.isArray(data?.previous) ? data.previous.slice(0, REORGANIZE_TABLE_MAX) : undefined;
	if (!previous?.length) return { feedback };
	if (previous.every((one) => Array.isArray(one?.trees))) {
		return { feedback, previous: previous.map((one) => ({ ...(typeof one.heading === 'string' && words(one.heading) ? { heading: words(one.heading).slice(0, 60) } : {}), trees: one.trees.filter((id: unknown) => typeof id === 'string' && ID.test(id.replace(/^shape:/, ''))).map((id: string) => id.replace(/^shape:/, '')) })) };
	}
	return {
		feedback,
		previous: previous.flatMap((one): ReorganizeLine[] => {
			const id = typeof one?.id === 'string' ? one.id.replace(/^shape:/, '') : '';
			const under = typeof one?.under === 'string' ? one.under.replace(/^shape:/, '') : null;
			if (!ID.test(id) || (under !== null && !ID.test(under))) return [];
			return [{ id, under, ...(typeof one.text === 'string' && words(one.text) ? { text: words(one.text).slice(0, 60) } : {}) }];
		})
	};
}

/** The user's question, with the last answer and what was said about it after it. `short` names each id as the model knows it. */
function revised(user: string, revise: Revise | undefined, previous: string): string {
	if (!revise) return user;
	const last = previous ? `\n\nYour last answer was:\n${previous}` : '';
	return `${user}${last}\n\nThe person looked at ${previous ? 'it' : 'your answer'} on their table and said: "${revise.feedback}"\nReply again in the same form, the whole of it, changed as they ask.`;
}

/** The question for reorganizing, asked again with feedback when there is some. */
export function revisePrompt(request: ReorganizeRequest, revise?: Revise): { system: string; user: string; ids: Map<string, string> } {
	const asked = reorganizePrompt(request);
	const lines = (revise?.previous ?? []) as ReorganizeLine[];
	if (!revise || !lines.length || 'trees' in (lines[0] as object)) return { ...asked, user: revised(asked.user, revise, '') };
	const short = new Map([...asked.ids].map(([one, real]) => [real, one]));
	const depth = new Map<string, number>();
	const outline = lines.map((line) => {
		const level = line.under === null ? 0 : (depth.get(line.under) ?? 0) + 1;
		depth.set(line.id, level);
		return `${'  '.repeat(level)}- ${line.text !== undefined ? `+: ${line.text}` : `${short.get(line.id) ?? line.id}`}`;
	});
	return { ...asked, user: revised(asked.user, revise, outline.join('\n')) };
}

/** The question for sorting, asked again with feedback when there is some. */
export function reviseSortPrompt(trees: SortTree[], revise?: Revise): { system: string; user: string; ids: Map<string, string> } {
	const asked = sortPrompt(trees);
	const groups = (revise?.previous ?? []) as SortGroup[];
	if (!revise || !groups.length || !('trees' in (groups[0] as object))) return { ...asked, user: revised(asked.user, revise, '') };
	const short = new Map([...asked.ids].map(([one, real]) => [real, one]));
	const outline = groups.flatMap((group) => group.heading ? [`- +: ${group.heading}`, ...group.trees.map((id) => `  - ${short.get(id) ?? id}`)] : group.trees.map((id) => `- ${short.get(id) ?? id}`));
	return { ...asked, user: revised(asked.user, revise, outline.join('\n')) };
}

/** Asks the Worker to sort trees by subject (`POST REORGANIZE_PATH?table=` with `{ trees }`). */
export function treeSorter(csrf: () => string | Promise<string>, path: string) {
	return async (trees: SortTree[], signal?: AbortSignal, revise?: Revise): Promise<SortGroup[]> => {
		const response = await fetch(path, { method: 'POST', credentials: 'same-origin', signal, headers: { 'content-type': 'application/json', 'x-csrf-token': await csrf() }, body: JSON.stringify({ trees, ...(revise ? { revise } : {}) }) });
		if (response.status === 403) throw new Error('Reorganizing notes is off for you or for someone on this table. It can be turned on under AI on your account page.');
		const body = (await response.json().catch(() => null)) as { groups?: SortGroup[]; error?: string } | null;
		if (!response.ok || !Array.isArray(body?.groups)) throw new Error(body?.error || 'The notes couldn’t be sorted just now.');
		return body.groups;
	};
}

/**
 * Things on a table written out as an outline in Markdown, as they are copied: what an arrow runs
 * to sits under what it runs from, and what an area holds sits under the area. Pasted back onto a
 * table (`markdown-tree.ts`), the outline comes back as the same tree.
 *
 * Pure: the canvas reads its shapes into `OutlineNode`s (`canvas/copyOutline.ts`).
 */

export interface OutlineNode {
	id: string;
	/** Its words as Markdown, a line at a time (`richMarkdownLines`). A first line `# …` is a heading. */
	lines: string[];
	/** Where it stands on the table, to put siblings in reading order. */
	x: number;
	y: number;
	/** The area it is in, when that area is part of the outline too. */
	within?: string;
}

/** Things this much apart, up or down, are on one line, read left to right. */
const SAME_ROW = 24;

const HEADING = /^(#{1,6})\s+(.*)$/;

/** Reading order: top to bottom, and left to right along a row. */
const reading = (a: OutlineNode, b: OutlineNode) => (Math.abs(a.y - b.y) <= SAME_ROW ? a.x - b.x : a.y - b.y);

/**
 * The outline as Markdown. Each arrow `from → to` hangs `to` under `from` (the first arrow to reach
 * a thing wins, and none makes a loop); anything not reached by an arrow hangs under its area.
 * Headings that start the tree stay headings, as pasted Markdown's do; everything else is a list
 * item, nested by two spaces. One thing alone is its words as they are.
 */
export function outlineMarkdown(nodes: OutlineNode[], links: { from: string; to: string }[]): string {
	const known = new Map(nodes.filter((node) => node.lines.some((line) => line.trim())).map((node) => [node.id, node]));
	if (!known.size) return '';
	const parent = new Map<string, string>();
	const above = (id: string, of: string) => {
		for (let at: string | undefined = of, steps = 0; at && steps <= known.size; at = parent.get(at), steps++) if (at === id) return true;
		return false;
	};
	for (const { from, to } of links) {
		if (from === to || !known.has(from) || !known.has(to) || parent.has(to) || above(to, from)) continue;
		parent.set(to, from);
	}
	for (const node of known.values()) {
		if (parent.has(node.id) || !node.within || !known.has(node.within) || above(node.id, node.within)) continue;
		parent.set(node.id, node.within);
	}
	const children = new Map<string | undefined, OutlineNode[]>();
	for (const node of known.values()) {
		const under = parent.get(node.id);
		children.set(under, [...(children.get(under) ?? []), node]);
	}
	for (const [under, list] of children) {
		list.sort(reading);
		// A root's branches can stand on both its sides: the left side's are read first, then the right's.
		const parentNode = under !== undefined && !parent.has(under) ? known.get(under) : undefined;
		if (parentNode) list.sort((a, b) => Number(b.x < parentNode.x) - Number(a.x < parentNode.x));
	}

	const roots = children.get(undefined) ?? [];
	if (known.size === 1) {
		// A heading alone on its line, as Markdown has it, before what follows.
		const [first, ...rest] = roots[0].lines;
		return (HEADING.test(first ?? '') && rest[0]?.trim() ? [first, '', ...rest] : roots[0].lines).join('\n').trim();
	}

	const out: string[] = [];
	/** A paragraph break is needed before the next line: after a heading, or between a list and what follows it. */
	let gap = false;
	const push = (line: string) => {
		if (gap && out.length) out.push('');
		gap = false;
		out.push(line);
	};
	const item = (node: OutlineNode, depth: number) => {
		const indent = '  '.repeat(depth);
		const [first, ...rest] = node.lines;
		// A heading inside a list is its words in bold.
		const heading = HEADING.exec(first ?? '');
		push(`${indent}- ${heading ? `**${heading[2]}**` : first ?? ''}`);
		for (const line of rest) out.push(line.trim() ? `${indent}  ${line}` : '');
		for (const child of children.get(node.id) ?? []) item(child, depth + 1);
	};
	const section = (node: OutlineNode) => {
		const heading = HEADING.exec(node.lines[0] ?? '');
		if (!heading) return item(node, 0);
		gap = true;
		push(node.lines[0]);
		const rest = node.lines.slice(1);
		if (rest.length) { gap = true; for (const line of rest) push(line); }
		gap = true;
		const kids = children.get(node.id) ?? [];
		// Its lists first, then the headings under it, as Markdown would have them.
		for (const child of kids) if (!HEADING.test(child.lines[0] ?? '')) item(child, 0);
		for (const child of kids) if (HEADING.test(child.lines[0] ?? '')) section(child);
		gap = true;
	};
	for (const root of roots) section(root);
	return out.join('\n').trim();
}

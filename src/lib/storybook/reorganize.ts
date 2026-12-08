/**
 * Reorganize, for stories: notes on a made-up planning call as they might be mapped live (people
 * introduce themselves, and the workshop's date, budget and booking tool come up in between), and
 * the outline Workers AI's gpt-oss-120b answered for them with `REORGANIZE_SYSTEM` on 2026-12-04
 * (ids only; the model also wrote each note's words).
 */
import { parseReorganize, type ReorganizeAnswer, type ReorganizeRequest, type Revise, type SortGroup, type SortTree } from '$lib/reorganize';

export const PLANNING_CALL = `- Robin's background
  - Lives in Leeds
  - Garden co op
    - Runs the seed library
    - Wants a booking tool
      - Shared calendar
      - Cheap to run
  - Room for thirty
    - Library hall free Thursdays
  - Likes lemon cake
- Sam introduces
  - Works in a bakery
    - Early shifts
  - Brings the projector
  - Worried about cost
    - Grant ends in March
    - Ask members first
  - Robin can do Thursdays
- Workshop date
  - March or April
  - Not over Easter
  - Library hall booked
- Budget
  - Snacks from the bakery
  - Grant covers the room
- Priya joins late
  - Teaches at the college
  - Can host a second session
    - College room for forty
  - Has run workshops before
    - Keep it to two hours
    - Name tags help
- Booking tool ideas
  - Spreadsheet first
  - Try the co op's server
    - Sam knows the admin
- Next steps
  - Robin emails the library
  - Priya drafts the agenda
  - Sam asks about the grant`;

const REPLY = `- +: Team members
  - n1
    - n2
    - n3
      - n4
      - n5
        - n6
        - n7
    - n8
      - n9
    - n10
  - n11
    - n12
      - n13
    - n14
    - n15
      - n16
      - n17
  - n26
    - n27
    - n28
      - n29
    - n30
      - n31
      - n32
- +: Workshop logistics
  - n19
    - n20
    - n21
    - n22
    - n18
  - n23
    - n24
    - n25
  - n33
    - n34
    - n35
      - n36
  - n37
    - n38
    - n39
    - n40`;

/**
 * A stand-in for `POST /api/tables/reorganize`: the model's answer, read as the Worker reads it. The
 * reply's ids are the notes in the order the Markdown lists them; the canvas may read them in
 * another order (a tall map is set out on both sides), so they are matched by words.
 */
export async function scriptedReorganize(request: ReorganizeRequest): Promise<ReorganizeAnswer> {
	await new Promise((done) => setTimeout(done, 600));
	const listed = PLANNING_CALL.split('\n').map((line) => line.replace(/^\s*(#|-)\s+/, '').trim());
	const ids = new Map<string, string>();
	for (const [index, words] of listed.entries()) {
		const note = request.notes.find((one) => one.text === words);
		if (note) ids.set(`n${index + 1}`, note.id);
	}
	const lines = parseReorganize(REPLY, request, ids);
	if (!lines) throw new Error('The notes couldn’t be reorganized just now.');
	return { lines };
}

/** The trees of the planning call by subject, as the sorting step might answer (by their top notes' words). */
const SUBJECTS: { heading?: string; tops: string[] }[] = [
	{ heading: 'Team members', tops: ['Robin\'s background', 'Sam introduces', 'Priya joins late'] },
	{ heading: 'Workshop logistics', tops: ['Workshop date', 'Budget', 'Booking tool ideas'] },
	{ tops: ['Next steps'] }
];

/** Asked again with what was said, as gpt-oss answered "put next steps in with the workshop logistics, and call the people subject Who is coming" (2026-12-04). */
const REVISED: { heading?: string; tops: string[] }[] = [
	{ heading: 'Who is coming', tops: SUBJECTS[0].tops },
	{ heading: 'Workshop logistics', tops: [...SUBJECTS[1].tops, 'Next steps'] }
];

/** A stand-in for sorting trees (`{ trees }`), a second and a half later; asked again with feedback, the revised answer. */
export async function scriptedSort(trees: SortTree[], _signal?: AbortSignal, revise?: Revise): Promise<SortGroup[]> {
	await new Promise((done) => setTimeout(done, 1500));
	return (revise ? REVISED : SUBJECTS).map((subject) => ({ ...(subject.heading ? { heading: subject.heading } : {}), trees: subject.tops.flatMap((top) => trees.filter((tree) => tree.text === top).map((tree) => tree.id)) }));
}

/** A stand-in for one part of a run in parts: the part as the model's whole answer has it, its top note kept on top. */
export function scriptedPart(whole: ReorganizeRequest) {
	let answer: Promise<ReorganizeAnswer> | undefined;
	return async (part: ReorganizeRequest): Promise<ReorganizeAnswer> => {
		const full = await (answer ??= scriptedReorganize(whole));
		await new Promise((done) => setTimeout(done, 1200));
		const inside = new Set(part.notes.map((note) => note.id));
		const top = part.notes.find((note) => !part.links.some((link) => link.to === note.id))!.id;
		const lines = full.lines.filter((line) => inside.has(line.id) && line.id !== top).map((line) => ({ id: line.id, under: line.under && inside.has(line.under) ? line.under : top }));
		return { lines: [{ id: top, under: null }, ...lines] };
	};
}

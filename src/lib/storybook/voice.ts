import { regroupOps, type VoiceOp, type VoiceRefineAnswer, type VoiceRefineRequest } from '$lib/voice-notes';
import type { VoiceSource } from '$lib/voice-source';

/** What a story's voice note "hears": each passage arrives a word at a time, then a pause. */
export const SPOKEN = [
	'so tables are canvases um where I lay things out',
	'a voice note should just write what I say',
	'and every pause starts a new block',
	'the layout could follow the argument like a tree'
];

/** A ramble: several things in one breath, one taken back, one changed, and the words that end it. */
export const RAMBLE = [
	'okay so for the workshop i need to book the room and um email the speakers and print the name tags',
	'actually scratch the name tags',
	'and the budget is due on thursday',
	'actually make that friday',
	'that\'s all'
];

/** Thinking aloud as a mind map: a topic, a sticky asked for and then filled, and two points made about the topic once it is selected. */
export const MINDMAP = [
	'planning the workshop',
	'add a sticky',
	'the venue needs a projector',
	'select planning the workshop',
	'we should invite the speakers early',
	'and print name tags'
];

/**
 * Steering a mind map aloud: a topic and two points under it, "right" onto the first point and one
 * under that, "go deeper" for a chain, then "left" back out and "new topic".
 */
export const STEER = [
	'planning the workshop',
	'the venue',
	'the speakers a keynote and a panel',
	'right',
	'it needs a projector',
	'go deeper',
	'borrow one from the library',
	'ask robin about it',
	'left',
	'left',
	'stay here',
	'the budget',
	'new topic',
	'next newsletter'
];

/** A ramble with "Lay out and connect" on: each passage becomes short branches hung from their topic, not sentences in a row. */
export const RAMBLE_MAP = [
	'i have a bunch of things i\'m working on but i\'m mostly procrastinating',
	'i feel like i\'m doing classic yak shaving like doing everything besides the work',
	'a couple things i want to do are revise the homepage on my website and publish some posts',
	'i also want to keep my journals updated'
];

/** A lecture heard from a browser tab, cut wherever the lecturer paused, an aside among it. */
export const LECTURE_NOTES = [
	'so I want to talk about how academics worked',
	'and the different ways of valuing the work that they did',
	'because if your primary lens on higher education is journal citation',
	'then a lot of work gets no credit at all',
	'like if you have written a textbook, or an introduction to something, or a public essay',
	'those things will not show up in your h factor at all',
	'um can everyone still hear me okay',
	'but they are all part of the same process of selecting what knowledge needs to be reproduced'
];

/** Thinking aloud in one breath, as Flux hears it: one long turn, punctuated, with no pause until the end. */
export const ONE_BREATH = 'Planning the trip to Lisbon in March. We should stay somewhere in Alfama, near the old town and the river. Things to do are the tile museum, the tram up the hill, and a day in Sintra. The budget is about two thousand for the week, flights included.';

/** Long sentences said without stopping, as in a talk: each is let go mid-turn while the next is still being said. */
export const LONG_SENTENCES = 'Around the early two thousands student work moves into databases and systems like Canvas and Courseworks, all of it kept in one place. The possibility of really a large scale collection of student writing begins to emerge for the first time. Simply the moment when the tools for analyzing them begin to be accessible also to small research teams. The moment the curriculum itself becomes something we can read across years, when our archives are finally searchable.';

/** What new notes are, chosen aloud: stickies, then text, then whichever each is added from. */
export const SHAPES = [
	'workshop ideas',
	'use stickies',
	'invite the speakers early',
	'print name tags',
	'switch to text',
	'the budget is due friday',
	'match what i\'m adding from',
	'select invite the speakers',
	'ask them for slides'
];

/** Shapes changed and steps taken back aloud: three notes on a topic made stickies, undone, redone, made text again, and one made a sticky. */
export const CONVERT = [
	'workshop to do',
	'book the room',
	'email the speakers',
	'make everything stickies',
	'undo',
	'redo',
	'turn all of the sticky notes into text boxes',
	'make that a sticky'
];

/** The Add drawer by voice: a thought, what is like it, some of those added by place and by name, then a block's page in pieces. */
export const DRAWER = [
	'calm tools for small websites',
	'show similar items',
	'add the second one',
	'add the first two',
	'add sander moolin',
	'select aesthetic crisis',
	'get context',
	'add the first one',
	'close the drawer'
];

/** What a chat story's dictation "hears": a message, then a follow-up. */
export const ASKED = [
	'so um which books about cooperatives are in the library',
	'and put the ones from this year on a table'
];

/** A voice note with requests in it: two thoughts, then things asked of the table. */
export const COMMANDS = [
	'create a markdown heading',
	'meeting notes',
	'testing one two three',
	'okay cool so this is a new block can you connect these two blocks with an arrow',
	'turn one two three into numbers',
	'draw a circle next to that and call it ideas',
	'make the first one blue',
	'add a new sticky connected by an arrow for work',
	'select the new block'
];

/** A source that speaks passages instead of listening, for stories and browser tests. */
export function scriptedSource(passages: string[] = SPOKEN, pace = 90): VoiceSource {
	return {
		name: 'script',
		async start(listener) {
			let stopped = false;
			void (async () => {
				const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
				for (const passage of passages) {
					const words = passage.split(' ');
					for (let count = 1; count <= words.length && !stopped; count++) {
						listener.onevent({ type: 'partial', text: words.slice(0, count).join(' ') });
						listener.onlevel?.(0.3 + 0.5 * Math.abs(Math.sin(count)));
						await wait(pace);
					}
					if (stopped) return;
					listener.onevent({ type: 'final', text: passage });
					listener.onevent({ type: 'break' });
					listener.onlevel?.(0.05);
					await wait(pace * 6);
				}
				if (!stopped) listener.onend();
			})();
			return () => { stopped = true; };
		}
	};
}

/** A transcriber like Flux: each passage is one turn, reported whole as it grows, and ended by a pause. */
export function scriptedTurns(passages: string[] = [ONE_BREATH], pace = 170): VoiceSource {
	return {
		name: 'script',
		async start(listener) {
			let stopped = false;
			void (async () => {
				const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
				for (const passage of passages) {
					const words = passage.split(' ');
					for (let count = 1; count <= words.length && !stopped; count++) {
						listener.onevent({ type: 'partial', text: words.slice(0, count).join(' '), whole: true });
						listener.onlevel?.(0.3 + 0.5 * Math.abs(Math.sin(count)));
						await wait(pace);
					}
					if (stopped) return;
					listener.onevent({ type: 'final', text: passage });
					listener.onevent({ type: 'break' });
					listener.onlevel?.(0.05);
					await wait(pace * 6);
				}
				if (!stopped) listener.onend();
			})();
			return () => { stopped = true; };
		}
	};
}

/** The stand-in's ear for the requests in `COMMANDS`: what each asks, as operations on the blocks spoken so far. */
function scriptedCommand(request: VoiceRefineRequest): { text: string; ops: VoiceOp[] } | undefined {
	const table = request.table;
	if (!request.commands || !table) return undefined;
	const heard = request.text.toLowerCase();
	const earlier = table.spoken.filter((id) => id !== request.id);
	const words = (id: string | undefined) => table.items.find((item) => item.id === id)?.text ?? '';
	const first = earlier[0], last = earlier[earlier.length - 1];
	// A heading asked for with no words: a stand-in, which the next thing said replaces.
	if (heard.includes('heading')) return { text: '', ops: [{ op: 'add_note', text: '# Heading', style: 'text' }] };
	if (heard.includes('scratch') && last) return { text: '', ops: [{ op: 'remove', ids: [last] }] };
	if (heard.includes('make that friday') && last) return { text: '', ops: [{ op: 'edit', edits: [{ id: last, text: words(last).replace(/thursday/i, 'Friday') }] }] };
	if (heard.includes('connect these two') && last && request.id) return { text: 'Okay, cool. So this is a new block.', ops: [{ op: 'connect', links: [{ from: last, to: request.id }] }] };
	if (heard.includes('into numbers') && first) return { text: '', ops: [{ op: 'edit', edits: [{ id: first, text: words(first).replace(/one,? two,? three/i, '1, 2, 3') }] }] };
	if (heard.includes('draw a circle') && last) return { text: '', ops: [{ op: 'add_shape', shape: 'ellipse', text: 'Ideas', right_of: last }] };
	if (heard.includes('add a sticky') && last) return { text: '', ops: [{ op: 'add_note', text: '', style: 'note', right_of: last, as: 'new1' }, { op: 'connect', links: [{ from: last, to: 'new1' }] }] };
	if (heard.includes('sticky') && last) return { text: '', ops: [{ op: 'add_note', text: 'Work', style: 'note', right_of: last, as: 'new1' }, { op: 'connect', links: [{ from: last, to: 'new1' }] }] };
	if (heard.includes('blue') && first) return { text: '', ops: [{ op: 'edit', edits: [{ id: first, color: 'blue' }] }] };
	return undefined;
}

/** A stand-in for the model: tidies the stories' passages, and says each follows the one before, the last branching from the first. */
/** A lecture playing in a tab, as the stories hear it. */
export const LECTURE = ['today we look at how cities share their public rooms', 'libraries lend space as well as books', 'a room booked once a week builds a habit', 'schools open their gyms in the evening'];

/** A members' meeting heard from a tab, a few subjects in turn and two gone back to at the end (Casey's call, 2026-12-04, retold). */
export const MEETING = [
	'okay so first thing, um, we stopped using the AI generated posts on the forum, people felt weird about it',
	'and I think we need to actually talk about what our norms are for using AI tools in general as a group',
	'the other big thing is the charter. we wrote it when we were like twelve people and now we are at two hundred fifty members',
	'so I have been gathering ideas for what a charter update would look like, there is a doc going around',
	'on the technical side it has been kind of a struggle, the emails went out but a bunch of people never got them',
	'okay moving on to money. we want to line up the allowance schedule with when open collective pays out',
	'open collective charges on the second of the month right now',
	'and some people asked whether we could charge on the first instead, and keep that separate from the payouts',
	'there is a thread about making the payment process clearer because honestly we are in the weeds on it',
	'so if anybody has any feedback on that proposal, I would love it. it is really helpful to hear how you as members are experiencing these systems',
	'one more thing on the charter, we should vote on it at the next meeting',
	'oh and going back to AI, maybe we just ask people to label anything that is AI assisted'
];

/**
 * What Workers AI's Llama 3.3 answered for each passage of `MEETING` (2026-12-04), each entry a note and
 * where it hangs: null for a new subject, a number for an entry of the same answer, words for a listed note.
 * `before`: under the old prompt, where it wrote listed notes as bare numbers that were read as new subjects.
 */
export const MEETING_NOTES: { before: [string, string | number | null][][]; after: [string, string | number | null][][] } = {
	before: [
		[['Stopped AI posts', null], ['People felt weird', 0]],
		[['Discuss AI norms', null]],
		[['Charter created', null], ['Originally twelve members', 0], ['Now two hundred fifty', 0]],
		[['Charter update planned', null], ['Doc being shared', 0]],
		[['Technical struggles', null], ['Emails not delivered', 0]],
		[['Money issue', null], ['Align allowance schedule', 0], ['With Open Collective payout', 1]],
		[['Open Collective payout date', null]],
		[['Alternative payout date', null], ['Charge on first', 0]],
		[['Payment process unclear', null]],
		[['Seeking feedback', null]],
		[['Vote on charter', null]],
		[['Label AI assisted content', null]]
	],
	after: [
		[['AI posts stopped', null], ['People felt weird', 0]],
		[['AI tool norms', null], ['Need discussion', 0]],
		[['Charter', null], ['Outdated', 0], ['Original size', 1], ['Current size', 1]],
		[['Charter update ideas', 'charter'], ['Doc going around', 0]],
		[['Technical struggles', null], ['Emails not delivered', 0]],
		[['Money', null], ['Align allowance schedule', 0], ['Open Collective payout', 1]],
		[['Payout day', 'open collective payout']],
		[['Alternative payout day', 'payout day'], ['Charge on 1st', 'payout day']],
		[['Payment process unclear', 'money']],
		[['Feedback wanted', 'payment process unclear']],
		[['Vote on charter', 'charter']],
		[['AI labeling', 'ai posts stopped']]
	]
};

/** The 11:43 call (Casey, 2026-12-04), retold: a passage for each note the tab sound's map got, in order. */
export const CALL_NOTES: { said: string; notes: [string, string | number | null][] }[] = [
	{ said: 'okay the mechanics are open now so we can get going', notes: [['Mechanics open', null]] },
	{ said: 'the agenda document is linked in the chat and it is open to all so please add a discussion item', notes: [['Agenda document', null], ['Linked in chat', 0], ['Open to all', 0], ['Add discussion item', 0]] },
	{ said: 'add the infrastructure items to the inbox, we will have the guarantees discussion and a rough prioritization', notes: [['Add infrastructure items', null], ['To the inbox', 0], ['Guarantees discussion', 0], ['Rough prioritization', 0]] },
	{ said: 'and then compute, we finally have time to turn to it', notes: [['Compute', null], ['Time to turn to it', 0]] },
	{ said: 'tara is on a train so she may be unable to speak, rob will speak instead', notes: [['Tara on train', null], ['May be unable to speak', 0], ['Rob to speak instead', 0]] },
	{ said: 'oh tara is here and speaking now, she is our compute steward', notes: [['Tara speaking', null], ['Compute steward', 0]] },
	{ said: 'so the compute working group has been talking about providers, inference providers, and the first survey insight is that people want to own their compute', notes: [['Compute working group', null], ['About providers', 0], ['Inference providers', 1], ['First survey insight', 1], ['Owning compute', 3]] },
	{ said: 'there was chatter in the compute matrix room about buying our own hardware in haifa and cooperating with other co-ops', notes: [['Compute matrix chatter', 'owning compute'], ['Buying own hardware', 0], ['Haifa', 1], ['Cooperating with co-ops', 0]] },
	{ said: 'or we reuse existing infrastructure, there have been many proposals', notes: [['Reuse existing infrastructure', 'owning compute'], ['Many proposals', 'owning compute']] }
];

/** How Workers AI's Llama 3.3 sorted the call's trees by subject, looking back over the map (2026-12-04). */
export const CALL_SUBJECTS: Record<string, string> = {
	'mechanics open': 'Meeting mechanics', 'agenda document': 'Meeting mechanics', 'add infrastructure items': 'Meeting mechanics',
	'tara on train': 'Tara speaking', 'tara speaking': 'Tara speaking',
	compute: 'Compute group', 'compute working group': 'Compute group'
};

/** A microphone that is on and hears nothing: the owner listening while a lecture plays. */
export function silentSource(): VoiceSource {
	return { name: 'script', async start() { return () => {}; } };
}

export async function scriptedRefine(request: VoiceRefineRequest): Promise<VoiceRefineAnswer> {
	await new Promise((resolve) => setTimeout(resolve, 900));
	// As the Worker does, each answer says what it used, so the stories' usage counter has something to count.
	const usage = { provider: 'story', model: 'stand-in', input: 600 + request.text.length, output: 40, usd: 0.00008 };
	// Looking back over a talk's map: its trees sorted by subject as the model sorted the 11:43 call's.
	if (request.regroup && request.table) {
		const subjects = new Map<string, string[]>();
		for (const item of request.table.items) {
			const subject = item.type !== 'arrow' && item.text ? CALL_SUBJECTS[item.text.toLowerCase()] : undefined;
			if (subject) subjects.set(subject, [...(subjects.get(subject) ?? []), item.id]);
		}
		const ops = regroupOps([...subjects].map(([text, ids]) => ({ text, ids })), request.table);
		return ops.length ? { text: '', ops, usage } : { text: '', none: true, usage };
	}
	const command = scriptedCommand(request);
	if (command) return { ...command, usage };
	// A mind map is asked for: the stories' ramble as short branches, each hung from its topic.
	if (request.map) {
		const heard = request.text.toLowerCase();
		const named = (words: string) => request.table?.items.find((item) => item.text?.toLowerCase().includes(words))?.id ?? request.items?.find((item) => item.text.toLowerCase().includes(words))?.id ?? null;
		// A meeting's notes, as the model answered them: every passage heard in this request, in order.
		const call = CALL_NOTES.some((one) => heard.includes(one.said));
		const meeting = call ? CALL_NOTES.flatMap((one, at) => (heard.includes(one.said) ? [at] : [])) : MEETING.flatMap((passage, at) => (heard.includes(passage.toLowerCase()) ? [at] : []));
		if (request.summarize && meeting.length) {
			const notes = call ? CALL_NOTES.map((one) => one.notes) : MEETING_NOTES[globalThis.location?.search.includes('before') ? 'before' : 'after'];
			// A listed note by its words, exactly: "charter" is Charter, not Charter update ideas.
			const exact = (words: string) => request.table?.items.find((item) => item.text?.toLowerCase() === words)?.id ?? request.items?.find((item) => item.text.toLowerCase() === words)?.id ?? null;
			const entries: [string, string | number | null][] = [];
			for (const at of meeting) {
				const offset = entries.length;
				// Words name a note of this same answer (passages held together) or one already on the table.
				const named = (words: string) => { const here = entries.findIndex(([text]) => text.toLowerCase() === words); return here >= 0 ? here : exact(words); };
				for (const [text, under] of notes[at]) entries.push([text, typeof under === 'number' ? under + offset : typeof under === 'string' ? named(under) : null]);
			}
			const [[text, follows], ...rest] = entries;
			if (typeof follows === 'number') return { text: '', none: true, usage };
			return { text, follows: typeof follows === 'string' ? follows : null, ...(rest.length ? { more: rest.map(([one]) => one), hangs: rest.map(([, under]) => under) } : {}), usage };
		}
		// Notes on the lecture, as the summarizing prompt asks for them: a point, and what backs it up under it.
		if (request.summarize && heard.includes('how academics worked')) return { text: 'How academic work is valued', follows: null, more: ['Journal citation as the main lens', 'Much work gets no credit'], hangs: [0, 1], usage };
		if (request.summarize && heard.includes('textbook')) return { text: 'Writing a textbook', follows: named('no credit'), more: ['Writing an introduction', 'Writing a public essay', 'Invisible in the h-factor', 'All part of choosing what knowledge is reproduced'], hangs: [named('no credit'), named('no credit'), named('no credit'), named('academic work')], usage };
		if (heard.includes('bunch of things')) return { text: 'Things I’m working on', follows: null, more: ['Mostly procrastinating'], hangs: [0], usage };
		if (heard.includes('yak shaving')) return { text: 'Classic yak shaving', follows: named('working on'), more: ['Everything besides the work'], hangs: [0], usage };
		if (heard.includes('couple things')) return { text: 'Things I want to do', follows: null, more: ['Revise the homepage', 'Publish some posts'], hangs: [0, 0], usage };
		if (heard.includes('keynote and a panel')) return { text: 'The speakers', more: ['A keynote', 'A panel'], hangs: [0, null], usage };
		// The one-breath trip, whether it comes as one passage or a few sentences at a time.
		if (heard.includes('lisbon') || heard.includes('alfama') || heard.includes('tile museum') || heard.includes('budget')) {
			const trip = named('lisbon');
			const notes: string[] = [], hangs: (string | number | null)[] = [];
			const add = (text: string, under: string | number | null) => { notes.push(text); hangs.push(under); };
			if (heard.includes('lisbon')) add('Trip to Lisbon in March', null);
			const top = heard.includes('lisbon') ? 0 : trip;
			if (heard.includes('alfama')) add('Stay in Alfama, near the old town and the river', top);
			if (heard.includes('tile museum')) { const at = notes.length; add('Things to do', top); add('The tile museum', at); add('The tram up the hill', at); add('A day in Sintra', at); }
			if (heard.includes('budget')) add('Budget about 2,000 for the week, flights included', top);
			const [text, ...more] = notes;
			const first = hangs[0];
			return { text, follows: typeof first === 'string' ? first : null, ...(more.length ? { more, hangs: hangs.slice(1) } : {}), usage };
		}
		// A lecture shared onto the call: its first passage is its topic, and the rest hang from it, in the lecture's own map.
		if (heard.includes('public rooms')) return { text: 'How cities share their public rooms', follows: null, usage };
		if (LECTURE.some((passage) => passage === heard)) return { text: `${request.text.charAt(0).toUpperCase()}${request.text.slice(1)}`, follows: named('public rooms'), usage };
		if (heard.includes('journals')) return { text: 'Keep my journals updated', follows: named('things i want to do'), usage };
	}
	// The convert story's notes each hang from its topic.
	const topic = request.connect ? request.items?.find((item) => item.text.toLowerCase().includes('workshop to do'))?.id : undefined;
	if (topic && CONVERT.includes(request.text)) return { text: `${request.text.charAt(0).toUpperCase()}${request.text.slice(1)}`, follows: topic, usage };
	if (request.correct && request.text.includes('book the room')) return { text: 'Book the room.', more: ['Email the speakers.', 'Print the name tags.'], usage };
	const tidy = request.text.replace(/\b(um|uh)\s+/g, '').replace(/^(and|so)\s+/, '');
	const text = request.correct ? `${tidy.charAt(0).toUpperCase()}${tidy.slice(1)}.`.replace('canvases where', 'canvases, where') : request.text;
	const spoken = (request.items ?? []).filter((item) => SPOKEN.some((passage) => item.text.toLowerCase().includes(passage.toLowerCase().split(' ').slice(-3).join(' '))));
	const follows = !request.connect ? undefined : request.text.includes('layout') ? spoken[0]?.id ?? null : spoken[spoken.length - 1]?.id ?? null;
	return { text, ...(follows !== undefined ? { follows } : {}), usage };
}

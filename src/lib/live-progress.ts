/**
 * How far something live mode set down on a table has got, from the moment its source has it to
 * the moment everything this site does with it is done: its source still making it (Are.na fetches
 * a page's title and picture for a few seconds after a save), a copy of its picture being kept, its
 * page being read for its words, and likeness being worked out for its words and its picture.
 * Steps that don't apply (no picture, AI features off) are passed over. Shared by the server, which
 * works out where each thing stands, and the table, which shows it on the block.
 */
import type { Block } from './tables';

export type LiveStage = 'received' | 'copying' | 'extracting' | 'embedding-text' | 'embedding-image' | 'done';

/** The steps in the order they happen, each with the words shown on the block while it is under way. */
export const LIVE_STAGES: { stage: LiveStage; label: string }[] = [
	{ stage: 'received', label: 'Received' },
	{ stage: 'copying', label: 'Saving a copy' },
	{ stage: 'extracting', label: 'Reading the page' },
	{ stage: 'embedding-text', label: 'Embedding text' },
	{ stage: 'embedding-image', label: 'Embedding picture' },
	{ stage: 'done', label: 'Done' }
];

export const stageLabel = (stage: LiveStage) => LIVE_STAGES.find((one) => one.stage === stage)?.label ?? stage;
/** The step's place among them, from 1, for "2 of 5". */
export const stageNumber = (stage: LiveStage) => LIVE_STAGES.findIndex((one) => one.stage === stage) + 1;

/** What the copy knows about one document. */
export interface ProgressFacts {
	/** Its source is still making it: it has its address and little else yet. */
	making: boolean;
	/** It has a picture at a web address. */
	picture: boolean;
	/** Keeping a copy of that picture has been tried (and it is kept, or couldn't be fetched). */
	pictureTried: boolean;
	pictureKept: boolean;
	/** A link with few words of its own whose page hasn't been read yet. */
	unread: boolean;
	/** Likeness was worked out for its words, or tried and marked failed. */
	wordsEmbedded: boolean;
	pictureEmbedded: boolean;
}

/** Which of the steps this copy takes: pictures are kept where there is a bucket, and likeness only for what the person turned on. */
export interface ProgressWork {
	keeps: boolean;
	words: boolean;
	pictures: boolean;
}

/** The first step not yet done, or `done`. */
export function stageOf(facts: ProgressFacts, work: ProgressWork): LiveStage {
	if (facts.making) return 'received';
	if (work.keeps && facts.picture && !facts.pictureTried) return 'copying';
	if (facts.unread) return 'extracting';
	if (work.words && !facts.wordsEmbedded) return 'embedding-text';
	if (work.pictures && facts.picture && !facts.pictureEmbedded) return 'embedding-image';
	return 'done';
}

/** One thing's progress as `/api/sources?progress=` answers it: where it stands, and its block as it reads now. */
export interface LiveProgress {
	key: string;
	stage: LiveStage;
	block: Block;
}

/** What a block on the table shows while it is being worked on. */
export interface LiveStatus {
	stage: LiveStage;
	/** When it was set down (milliseconds), for the count of how long it has been at it. */
	since: number;
	/** When it was done (milliseconds): the count stops there. */
	at?: number;
}

/** "7s", "1m 05s": how long something has been at it. */
export function elapsed(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

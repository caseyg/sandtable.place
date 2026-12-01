/** Where one source's copy on the site stands, as `/api/sources` tells the owner's settings. */
export interface SourceStatus {
	source: string;
	name: string;
	icon: string;
	/** Linked on the account page, whether or not it can be copied. */
	linked?: boolean;
	/** It has what copying needs: a sign-in, a token or addresses. Linked but not configured is paused. */
	configured: boolean;
	documents: number;
	private: number;
	highlights: number;
	withText: number;
	/** ISO time of the newest thing saved. */
	newest?: string;
	/** ISO time the last pass finished. */
	synced?: string;
	/** A pass is under way. */
	syncing: boolean;
	/** A first whole pass has finished. */
	everything: boolean;
	/** Documents whose likeness has been worked out. */
	embedded?: number;
	/** How far the pass under way has got: the part being copied, and the whole pass as a fraction from 0 to 1. */
	progress?: { label: string; fraction: number; done?: number; total?: number };
	/** The service asked the sync to wait until this ISO time (a rate limit). */
	waiting?: string;
}

/** One kind of vector: how many there are to make, how many are made, and the tokens the model counted for `counted` of them. */
export interface VectorProgress { total: number; done: number; counted: number; tokens: number }

/** How far reading the words in stored pictures has got, as `/api/sources?pictures` tells the owner's settings. */
export interface PictureReading {
	/** Pictures in the copy, each address once. */
	total: number;
	read: number;
	withWords: number;
	/** Pictures with a description of what they show. */
	described?: number;
	/** Pictures that couldn't be fetched or read. */
	failed: number;
	/** The site's own copies of the pictures: addresses with a file kept, the files' size in bytes, and addresses that couldn't be fetched. */
	kept?: { kept: number; bytes: number; failed: number };
	/**
	 * How far likeness has got. `text`: documents with a vector for their words. `images`: documents with a picture
	 * that have a vector for it. `counted` and `tokens` are what the model has counted since counting began, for the cost of one.
	 */
	likeness?: { text: VectorProgress; images: VectorProgress & { failed: number; /** Of those counted, how many had to be shrunk first, which is what costs. */ shrunk?: number } };
	/** How many more the owner asked to have read; above 0 while a pass is under way. */
	asked: number;
	/** What the reading has used, as the model counts it. */
	usage: { pictures: number; input: number; output: number };
	/** Why the last pass stopped by itself, in the model's own words: it wasn't answering. */
	error?: string;
	/** The latest read, newest first, to judge the reading by. */
	recent: { url: string; text: string; about?: string; at: string; failed: boolean; /** Addresses this picture was found at: resized copies share one reading. */ copies?: number; /** The site has its own copy of it. */ kept?: boolean }[];
}

/** The pictures that couldn't be fetched, as `/api/sources?pictures=failed` tells the owner's settings. Pairs are a name and a count. */
export interface PictureFailures {
	/** Addresses that couldn't be fetched and still can't. */
	total: number;
	/** Of those, how many have been looked for again. */
	sought: number;
	/** Pictures their own host gave on a second asking, and pictures found at another address on the saved page. */
	back: number;
	moved: number;
	why: [string, number][];
	sources: [string, number][];
	years: [string, number][];
	/** The hosts with the most, each with its commonest trouble. */
	hosts: [string, number, string][];
}

export interface SourcesState { available: boolean; sources: SourceStatus[]; error?: string }

/** Sources that are linked but can't be copied (a sign-in that needs doing again, a missing token), so nothing new comes from them. */
export const pausedSources = (statuses: SourceStatus[]): SourceStatus[] => statuses.filter((status) => status.linked && !status.configured);

/** Names in a list: "Are.na", "Are.na and Raindrop", "Are.na, Raindrop and Readwise". */
export function namesList(names: string[]): string {
	return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

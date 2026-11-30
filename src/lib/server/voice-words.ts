/**
 * Where a person's voice-note known words are kept: one object in their own part of `STATE`
 * (`people/<id>/voice/words.json`, through `personBucket`), so the list is the same on every device
 * they sign in on, and is theirs alone.
 */
import { cleanWords } from '../voice-notes';

const KEY = 'voice/words.json';
type Bucket = Pick<R2Bucket, 'get' | 'put'>;

export async function readWords(bucket: Bucket | undefined): Promise<string[]> {
	const kept = bucket ? await (await bucket.get(KEY).catch(() => null))?.json<{ words?: unknown }>().catch(() => null) : null;
	return cleanWords(kept?.words);
}

/** Adds words (newest first) and takes words out, whatever their capitals; answers the list as kept. */
export async function changeWords(bucket: Bucket, add: unknown, remove: unknown): Promise<string[]> {
	const gone = new Set(cleanWords(remove).map((word) => word.toLowerCase()));
	const words = cleanWords([...cleanWords(add), ...(await readWords(bucket))]).filter((word) => !gone.has(word.toLowerCase()));
	await bucket.put(KEY, JSON.stringify({ words, updatedAt: new Date().toISOString() }), { httpMetadata: { contentType: 'application/json' } });
	return words;
}

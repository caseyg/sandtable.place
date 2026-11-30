/**
 * One person's part of the STATE bucket: every key a person's `SourceStore` writes (raw records,
 * kept pictures) goes under `people/<id>/`, so nothing of theirs can land beside someone else's,
 * and deleting their data is deleting one prefix.
 */
export const personPrefix = (owner: string) => `people/${owner}/`;

type Bucket = Pick<R2Bucket, 'get' | 'put' | 'head' | 'delete' | 'list'>;

export function personBucket(bucket: Bucket, owner: string): Bucket {
	const prefix = personPrefix(owner);
	const key = (name: string) => `${prefix}${name}`;
	return {
		get: ((name: string, options?: R2GetOptions) => bucket.get(key(name), options)) as Bucket['get'],
		put: ((name: string, value: never, options?: R2PutOptions) => bucket.put(key(name), value, options)) as Bucket['put'],
		head: (name: string) => bucket.head(key(name)),
		delete: (names: string | string[]) => bucket.delete(Array.isArray(names) ? names.map(key) : key(names)),
		list: async (options?: R2ListOptions) => {
			const listed = await bucket.list({ ...options, prefix: key(options?.prefix ?? '') });
			return { ...listed, objects: listed.objects.map((object) => Object.assign(Object.create(Object.getPrototypeOf(object)), object, { key: object.key.slice(prefix.length) })) };
		}
	} as Bucket;
}

/** Deletes everything under a person's prefix. Returns how many objects went. */
export async function deletePerson(bucket: Pick<R2Bucket, 'list' | 'delete'>, owner: string): Promise<number> {
	let count = 0, cursor: string | undefined;
	do {
		const listed = await bucket.list({ prefix: personPrefix(owner), cursor, limit: 1000 });
		if (listed.objects.length) await bucket.delete(listed.objects.map((object) => object.key));
		count += listed.objects.length;
		cursor = listed.truncated ? listed.cursor : undefined;
	} while (cursor);
	return count;
}

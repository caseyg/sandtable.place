import { templateProblem, usableTemplates, DEFAULT_TEMPLATE, type SyndicationTemplates } from '../../syndication-template';

const KEY = 'private/settings/syndication-templates.json';

/** The owner's template for each network's social copy; the default where none is saved. */
export async function readTemplates(bucket: R2Bucket | undefined): Promise<SyndicationTemplates> {
	const stored = bucket ? await bucket.get(KEY) : null;
	return usableTemplates(stored ? await stored.json().catch(() => null) : null);
}

/** Save both templates. An empty one goes back to the default; returns why one can't be saved. */
export async function writeTemplates(bucket: R2Bucket, value: unknown): Promise<{ templates: SyndicationTemplates } | { error: string }> {
	const given = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const templates = {} as SyndicationTemplates;
	for (const service of ['bluesky', 'mastodon'] as const) {
		const template = typeof given[service] === 'string' ? given[service].replace(/\r\n?/g, '\n') : '';
		const problem = template.trim() ? templateProblem(template) : '';
		if (problem) return { error: problem };
		templates[service] = template.trim() ? template : DEFAULT_TEMPLATE;
	}
	await bucket.put(KEY, JSON.stringify(templates));
	return { templates };
}

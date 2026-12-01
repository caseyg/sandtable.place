/**
 * Readwise's webhook, shared by the account page and the server (`server/sources/hooks.ts`).
 */

/** The events Readwise's webhooks send (docs.readwise.io/highlights/docs/webhooks), and what each says, for the owner's page. */
export const READWISE_EVENTS: Record<string, string> = {
	'readwise.highlight.created': 'a new highlight',
	'reader.any_document.created': 'a new Reader document',
	'reader.document.created': 'a new Reader document',
	'reader.non_feed_document.created': 'a new Reader document',
	'reader.feed_document.created': 'a new feed document',
	'reader.document.tags_updated': 'changed tags',
	'reader.document.finished': 'a document finished',
	'reader.document.archived': 'a document archived',
	'reader.document.moved_to_later': 'a document moved to Later',
	'reader.document.moved_to_inbox': 'a document moved to the Inbox',
	'reader.document.shortlisted': 'a document shortlisted'
};

/** Readwise's event types to tick, by the names its form uses, and what each brings. */
export const HOOK_EVENTS: { name: string; why: string }[] = [
	{ name: 'Readwise Highlight Created', why: 'highlights, from Reader, Kindle and the rest' },
	{ name: 'Reader Non Feed Document Created', why: 'what you save to Reader' },
	{ name: 'Reader Document Tags Updated', why: 'so tags stay right' },
	{ name: 'Reader Document Moved To Later', why: 'so shelves stay right' },
	{ name: 'Reader Document Moved To Inbox', why: '' },
	{ name: 'Reader Document Archived', why: '' }
];

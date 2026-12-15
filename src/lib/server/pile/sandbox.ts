/**
 * The sandbox: sample saves from every kind of source, for anyone to explore Sandpile with before
 * linking their own, like Stripe's test mode. One shared, published key reads them
 * (`SANDBOX_KEY`); it reads nothing else, and can't process links or write anything.
 *
 * The saves live in their own store (`SANDBOX_OWNER`), put there the first time the key is used
 * after `SANDBOX_VERSION` changes, with their likeness worked out so search by meaning and
 * "similar" work too. The words are short descriptions written for the sandbox, not copies.
 */
export { SANDBOX_KEY } from '../../pile-sandbox';
export const SANDBOX_OWNER = 'sandbox:v1';
export const SANDBOX_VERSION = '2026-12-15.1';
/** Its private samples show too, so what a token with consent sees can be tried. */
export const SANDBOX_SOURCES = ['arena', 'bluesky', 'mastodon', 'raindrop', 'readwise', 'websites', 'bookmarks', 'uploads'];

/** The samples themselves are plain data, shared with the landing page's hourglass (`$lib/pile-sandbox-docs`). */
export { SANDBOX_DOCS } from '../../pile-sandbox-docs';

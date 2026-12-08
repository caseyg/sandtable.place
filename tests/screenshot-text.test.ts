import { describe, expect, test } from 'bun:test';
import { screenshotText, screenshotTextRequest, textIn, TEXT_MARK } from '../src/lib/server/screenshot-text';
import { fullScreenshotKey } from '../src/lib/server/screenshot';
import { anyPassage } from '../src/lib/table-clipping';

const page = 'https://example.com/a';
const text = { width: 1280, height: 4000, lines: [{ s: 'I am thinking specifically of', x: 304, y: 1500, w: 300, h: 23 }] };

/** An R2 bucket holding a kept capture of the page, and whatever is put in it after. */
async function bucket() {
	const kept = new Map<string, { body: string; customMetadata?: Record<string, string> }>();
	kept.set(await fullScreenshotKey(page), { body: 'jpeg', customMetadata: { width: '1280', height: '4000' } });
	return {
		kept,
		head: async (key: string) => { const found = kept.get(key); return found ? { size: 1, customMetadata: found.customMetadata } : null; },
		get: async (key: string) => { const found = kept.get(key); return found ? { json: async () => JSON.parse(found.body) } : null; },
		put: async (key: string, body: string) => void kept.set(key, { body })
	};
}

describe('the words of a whole-page screenshot', () => {
	test('read at the capture’s width by a script that runs as sent', () => {
		const request = screenshotTextRequest(page);
		expect(request.viewport.width).toBe(1280);
		expect(request.waitForSelector.selector).toBe(`#${TEXT_MARK}`);
		expect(() => new Function(request.addScriptTag[0].content)).not.toThrow();
	});

	test('read back out of the page’s markup', () => {
		expect(textIn(`<p>x</p><script type="application/json" id="${TEXT_MARK}">${JSON.stringify(text)}</script>`)?.lines[0].s).toBe('I am thinking specifically of');
		expect(textIn('<p>x</p>')).toBeNull();
	});

	test('read once and kept beside the capture; nothing for a page with no capture', async () => {
		const SCREENSHOTS = await bucket();
		const env = { SCREENSHOTS: SCREENSHOTS as unknown as R2Bucket, CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'token' };
		let asked = 0;
		const fetcher = (async (url: string) => {
			asked++;
			expect(url).toEndWith('/browser-rendering/content');
			return Response.json({ success: true, result: `<script type="application/json" id="${TEXT_MARK}">${JSON.stringify(text)}</script>` });
		}) as unknown as typeof fetch;
		expect((await screenshotText(env, page, { fetcher }))?.lines.length).toBe(1);
		expect((await screenshotText(env, page, { fetcher }))?.lines.length).toBe(1);
		expect(asked).toBe(1);
		expect(await screenshotText(env, 'https://example.com/other', { fetcher })).toBeNull();
	});

	test('any words selected over it can be clipped', () => {
		expect(anyPassage('  I am\nthinking  ')).toBe('I am thinking');
		expect(anyPassage(' I ')).toBeNull();
	});
});

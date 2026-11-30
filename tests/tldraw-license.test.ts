import { describe, expect, test } from 'bun:test';
import { siteLicenseKey, TLDRAW_PREVIEW_LICENSE_KEY, tldrawLicenseKey, tldrawLicensed } from '../src/lib/tldraw-license';

const SITE = 'tldraw-sandtable-2027-12-01/abc.def';
const PREVIEW = 'tldraw-2026-12-10/abc.def';
const HOST = 'some-branch-sandtable.someone.workers.dev';
const NOW = new Date('2026-12-01T00:00:00Z');

describe('tldraw licence', () => {
	test('no preview key outside a preview build', () => {
		expect(TLDRAW_PREVIEW_LICENSE_KEY).toBe('');
		expect(tldrawLicensed(HOST)).toBe(false);
	});

	test('the site uses its own key, and stays up only with one', () => {
		expect(tldrawLicenseKey('sandtable.place', PREVIEW, SITE)).toBe(SITE);
		expect(tldrawLicensed('sandtable.place', '', NOW, SITE)).toBe(true);
		expect(tldrawLicensed('sandtable.place', '', NOW, '')).toBe(false);
	});

	test('localhost needs no key', () => {
		for (const host of ['localhost', '127.0.0.1']) expect(tldrawLicensed(host, '', NOW, '')).toBe(true);
	});

	test('other hosts use the preview key until it expires', () => {
		expect(tldrawLicenseKey(HOST, PREVIEW, SITE)).toBe(PREVIEW);
		expect(tldrawLicensed(HOST, PREVIEW, new Date('2026-12-10T12:00:00Z'))).toBe(true);
		expect(tldrawLicensed(HOST, PREVIEW, new Date('2026-12-11T00:00:01Z'))).toBe(false);
	});

	test("the Worker's own key reaches the canvas, so a key set as a secret works", () => {
		expect(siteLicenseKey({ PUBLIC_TLDRAW_LICENSE_KEY: ` ${SITE}\n` })).toBe(SITE);
		expect(siteLicenseKey({})).toBe('');
		expect(siteLicenseKey(undefined)).toBe('');
	});
});

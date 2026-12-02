import { describe, expect, test } from 'bun:test';
import { memoryD1 } from './helpers/d1';
import { adoptPerson, askHome, issuePass, previewOrigin, redeemPass, signinHome } from '../src/lib/server/accounts/preview-signin';
import { createEmailLink, redeemEmailLink, userByEmail } from '../src/lib/server/accounts/store';

async function homeWithCasey() {
	const db = memoryD1();
	const made = await createEmailLink(db, 'casey@example.com', { admin: 'casey@example.com' });
	const { user } = (await redeemEmailLink(db, (made as { token: string }).token))!;
	await db.prepare('UPDATE users SET name = ?, handle = ? WHERE id = ?').bind('Casey', 'casey', user.id).run();
	return { db, user };
}

const PREVIEW = 'https://claude-thing-sandtable.caseygollan.workers.dev';

describe('which addresses are previews', () => {
	test('branch and version previews of this Worker', () => {
		expect(previewOrigin(PREVIEW, {})).toBe(PREVIEW);
		expect(previewOrigin('https://8a1b2c3d-sandtable.caseygollan.workers.dev/', {})).toBe('https://8a1b2c3d-sandtable.caseygollan.workers.dev');
	});
	test('nothing else', () => {
		for (const bad of [
			'https://sandtable.caseygollan.workers.dev',
			'https://evil.example/-sandtable.caseygollan.workers.dev',
			'https://x-sandtable.caseygollan.workers.dev.evil.example',
			'https://a.b-sandtable.caseygollan.workers.dev',
			'http://x-sandtable.caseygollan.workers.dev',
			'https://x-sandtable.caseygollan.workers.dev/auth/preview/return',
			'https://user@x-sandtable.caseygollan.workers.dev',
			'https://x-sandtable.someoneelse.workers.dev',
			'javascript:alert(1)',
			''
		]) expect(previewOrigin(bad, {})).toBeNull();
	});
	test('PREVIEW_HOSTS can name others, and local ones may be http', () => {
		expect(previewOrigin('http://localhost:8790', { PREVIEW_HOSTS: 'localhost:8790' })).toBe('http://localhost:8790');
		expect(previewOrigin(PREVIEW, { PREVIEW_HOSTS: 'localhost:8790' })).toBeNull();
	});
	test('only previews have a home', () => {
		expect(signinHome({})).toBeNull();
		expect(signinHome({ SIGNIN_HOME: 'https://sandtable.place/' })).toBe('https://sandtable.place');
		expect(signinHome({ SIGNIN_HOME: 'http://sandtable.place' })).toBeNull();
	});
});

describe('passes', () => {
	test('work once, and only for the preview they were made for', async () => {
		const { db, user } = await homeWithCasey();
		const code = await issuePass(db, user.id, PREVIEW);
		expect(await redeemPass(db, code, 'https://other-sandtable.caseygollan.workers.dev')).toBeNull();
		const code2 = await issuePass(db, user.id, PREVIEW);
		expect(await redeemPass(db, code2, PREVIEW)).toEqual({ email: 'casey@example.com', name: 'Casey', handle: 'casey', admin: true });
		expect(await redeemPass(db, code2, PREVIEW)).toBeNull();
		expect(await redeemPass(db, 'made-up', PREVIEW)).toBeNull();
	});
	test('expire', async () => {
		const { db, user } = await homeWithCasey();
		const code = await issuePass(db, user.id, PREVIEW);
		await db.prepare('UPDATE preview_passes SET expires = ?').bind(new Date(Date.now() - 1000).toISOString()).run();
		expect(await redeemPass(db, code, PREVIEW)).toBeNull();
	});
});

describe('on the preview', () => {
	test('makes the same person, without an invite, then finds them again', async () => {
		const preview = memoryD1();
		const someone = await createEmailLink(preview, 'someone@example.com', { admin: 'someone@example.com' });
		await redeemEmailLink(preview, (someone as { token: string }).token);
		await preview.prepare("UPDATE users SET handle = 'casey'").run(); // the handle is taken here
		const person = { email: 'casey@example.com', name: 'Casey', handle: 'casey', admin: true };
		const made = await adoptPerson(preview, person);
		expect(made).toMatchObject({ email: 'casey@example.com', name: 'Casey', handle: null, admin: true });
		await preview.prepare('UPDATE users SET name = ? WHERE id = ?').bind('Preview name', made.id).run();
		const again = await adoptPerson(preview, person);
		expect(again.id).toBe(made.id);
		expect(again.name).toBe('Preview name');
		expect((await userByEmail(preview, 'casey@example.com'))?.id).toBe(made.id);
	});
	test('trades the code with the live site end to end', async () => {
		const { db, user } = await homeWithCasey();
		const code = await issuePass(db, user.id, PREVIEW);
		const { POST } = await import('../src/routes/api/auth/preview/redeem/+server');
		const fakeFetch = (async (input: URL, init: RequestInit) => {
			expect(String(input)).toBe('https://sandtable.place/api/auth/preview/redeem');
			return POST({ request: new Request(input, init), platform: { env: { DB: db } } } as never);
		}) as unknown as typeof fetch;
		expect(await askHome('https://sandtable.place', code, PREVIEW, fakeFetch)).toEqual({ email: 'casey@example.com', name: 'Casey', handle: 'casey', admin: true });
		expect(await askHome('https://sandtable.place', code, PREVIEW, fakeFetch)).toBeNull();
	});
	test('a preview never vouches for anyone itself', async () => {
		const { db, user } = await homeWithCasey();
		const code = await issuePass(db, user.id, PREVIEW);
		const { POST } = await import('../src/routes/api/auth/preview/redeem/+server');
		const response = await POST({ request: new Request('https://x/api/auth/preview/redeem', { method: 'POST', body: JSON.stringify({ code, origin: PREVIEW }) }), platform: { env: { DB: db, SIGNIN_HOME: 'https://sandtable.place' } } } as never);
		expect(response.status).toBe(404);
	});
});

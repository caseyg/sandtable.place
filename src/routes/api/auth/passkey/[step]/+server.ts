import type { RequestHandler } from './$types';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { addPasskey, bumpPasskey, keepChallenge, passkeyById, passkeysFor, removePasskey, startSession, takeChallenge } from '$lib/server/accounts/store';
import { PRIVATE, sameOrigin, userRequest } from '$lib/server/accounts/session';
import { base64url } from '$lib/server/social/dpop';

export const prerender = false;

const MAX_PASSKEYS = 10;
const fromB64 = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (body: unknown, status = 200, headers: HeadersInit = {}) => Response.json(body, { status, headers: { ...PRIVATE, ...headers } });

/**
 * Passkeys, after email sign-in. `register-options` / `register` add one to the signed-in account;
 * `login-options` / `login` sign in with one; `remove` takes one off. The passkey is bound to the
 * host this request came in on, so a branch preview keeps its own.
 */
export const POST: RequestHandler = async ({ params, request, platform, url }) => {
	const db = platform?.env?.DB;
	if (!db) return json({ error: 'Sign-in isn’t set up here.' }, 503);
	if (!sameOrigin(request)) return json({ error: 'Forbidden' }, 403);
	const rpID = url.hostname;
	const origin = url.origin;
	const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

	switch (params.step) {
		case 'register-options': {
			const viewer = await userRequest(request, platform?.env, { write: true });
			if (viewer instanceof Response) return viewer;
			const existing = await passkeysFor(db, viewer.id);
			if (existing.length >= MAX_PASSKEYS) return json({ error: 'That’s as many passkeys as an account can have.' }, 409);
			const options = await generateRegistrationOptions({
				rpName: 'Sandtable',
				rpID,
				userName: viewer.email,
				userDisplayName: viewer.name || viewer.email,
				userID: new TextEncoder().encode(viewer.id),
				attestationType: 'none',
				authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
				excludeCredentials: existing.map((key) => ({ id: key.id, transports: key.transports as never }))
			});
			return json({ options, challenge: await keepChallenge(db, options.challenge, viewer.id) });
		}
		case 'register': {
			const viewer = await userRequest(request, platform?.env, { write: true });
			if (viewer instanceof Response) return viewer;
			const kept = typeof body.challenge === 'string' ? await takeChallenge(db, body.challenge) : null;
			if (!kept || kept.userId !== viewer.id) return json({ error: 'That took too long. Try again.' }, 400);
			try {
				const result = await verifyRegistrationResponse({ response: body.response as never, expectedChallenge: kept.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false });
				if (!result.verified || !result.registrationInfo) return json({ error: 'That passkey couldn’t be added.' }, 400);
				const { credential } = result.registrationInfo;
				await addPasskey(db, { id: credential.id, userId: viewer.id, publicKey: base64url(credential.publicKey), counter: credential.counter, transports: credential.transports ?? [], name: typeof body.name === 'string' ? body.name : 'Passkey' });
				return json({ added: true, passkeys: (await passkeysFor(db, viewer.id)).map(({ id, name, created }) => ({ id, name, created })) });
			} catch {
				return json({ error: 'That passkey couldn’t be added.' }, 400);
			}
		}
		case 'login-options': {
			const options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' });
			return json({ options, challenge: await keepChallenge(db, options.challenge, null) });
		}
		case 'login': {
			const kept = typeof body.challenge === 'string' ? await takeChallenge(db, body.challenge) : null;
			const response = body.response as { id?: string } | undefined;
			const key = response?.id ? await passkeyById(db, response.id) : null;
			if (!kept || !key) return json({ error: 'That passkey isn’t on an account here.' }, 400);
			try {
				const result = await verifyAuthenticationResponse({
					response: response as never,
					expectedChallenge: kept.challenge,
					expectedOrigin: origin,
					expectedRPID: rpID,
					credential: { id: key.id, publicKey: fromB64(key.publicKey), counter: key.counter, transports: key.transports as never },
					requireUserVerification: false
				});
				if (!result.verified) return json({ error: 'That passkey couldn’t sign you in.' }, 400);
				await bumpPasskey(db, key.id, result.authenticationInfo.newCounter);
				const { cookie } = await startSession(db, key.userId);
				return json({ signedIn: true }, 200, { 'set-cookie': cookie });
			} catch {
				return json({ error: 'That passkey couldn’t sign you in.' }, 400);
			}
		}
		case 'remove': {
			const viewer = await userRequest(request, platform?.env, { write: true });
			if (viewer instanceof Response) return viewer;
			if (typeof body.id === 'string') await removePasskey(db, viewer.id, body.id);
			return json({ passkeys: (await passkeysFor(db, viewer.id)).map(({ id, name, created }) => ({ id, name, created })) });
		}
	}
	return json({ error: 'Not found' }, 404);
};

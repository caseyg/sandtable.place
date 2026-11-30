/**
 * The browser's side of accounts: who is signed in (one check per page load, shared), the emailed
 * link, passkeys and signing out. The session cookie is HttpOnly; this only asks the server.
 */
export interface SignedIn { id: string; name: string; handle: string | null; email: string; admin: boolean }
export interface AccountSession { user: SignedIn | null; csrf?: string }

let check: Promise<AccountSession> | undefined;

/** Who is signed in here. Cached for the page; `fresh` asks again. */
export function accountSession(fresh = false): Promise<AccountSession> {
	if (fresh) check = undefined;
	check ??= fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
		.then(async (response) => {
			const body = (await response.json().catch(() => ({}))) as { authenticated?: boolean; user?: SignedIn; csrf?: string };
			return body.authenticated && body.user ? { user: body.user, csrf: body.csrf } : { user: null };
		})
		.catch(() => ({ user: null }));
	return check;
}

async function post<T>(path: string, body: unknown, csrf?: string): Promise<T> {
	const response = await fetch(path, {
		method: 'POST',
		credentials: 'same-origin',
		cache: 'no-store',
		headers: { 'content-type': 'application/json', ...(csrf ? { 'x-csrf-token': csrf } : {}) },
		body: JSON.stringify(body)
	});
	const data = (await response.json().catch(() => ({}))) as T & { error?: string };
	if (!response.ok) throw new Error(data.error || 'That didn’t go through. Try again in a moment.');
	return data;
}

export const emailSignIn = (email: string, invite?: string | null, returnTo?: string | null) => post<{ sent: true }>('/api/auth/email', { email, invite, returnTo });

export async function signOut(): Promise<void> {
	await post('/api/auth/signout', {});
	check = undefined;
}

/** Whether this browser can use passkeys with the platform's own JSON methods. */
export function passkeysSupported(): boolean {
	return typeof PublicKeyCredential !== 'undefined' && typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' && typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function';
}

export function passkeyError(cause: unknown): string {
	return cause instanceof Error && cause.name === 'NotAllowedError' ? 'The passkey prompt was closed or timed out.' : cause instanceof Error ? cause.message : 'The passkey couldn’t be used.';
}

export async function signInWithPasskey(): Promise<void> {
	const { options, challenge } = await post<{ options: PublicKeyCredentialRequestOptionsJSON; challenge: string }>('/api/auth/passkey/login-options', {});
	const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
	await post('/api/auth/passkey/login', { challenge, response: (credential as PublicKeyCredential).toJSON() });
	check = undefined;
}

export interface PasskeySummary { id: string; name: string; created: string }

export async function addPasskey(csrf: string, name = 'Passkey'): Promise<PasskeySummary[]> {
	const { options, challenge } = await post<{ options: PublicKeyCredentialCreationOptionsJSON; challenge: string }>('/api/auth/passkey/register-options', {}, csrf);
	const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
	return (await post<{ passkeys: PasskeySummary[] }>('/api/auth/passkey/register', { challenge, name, response: (credential as PublicKeyCredential).toJSON() }, csrf)).passkeys;
}

export async function removePasskey(csrf: string, id: string): Promise<PasskeySummary[]> {
	return (await post<{ passkeys: PasskeySummary[] }>('/api/auth/passkey/remove', { id }, csrf)).passkeys;
}

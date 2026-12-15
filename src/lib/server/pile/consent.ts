/**
 * Which sources a private-consent token would open: those where the person has private saves now.
 * Shown by name on the consent screen, and stored with the token exactly as shown.
 */
import type { SourceBackend } from '../sources/access';
import { sourceInfo } from '../../source-links';
import { UPLOADS } from '../sources/uploads';

export interface PrivateSource { source: string; name: string; count: number }

export async function privateSources(backend: SourceBackend | null): Promise<PrivateSource[]> {
	if (!backend) return [];
	const statuses = await Promise.resolve(backend.status()).catch(() => []);
	return statuses.filter((status) => status.private > 0).map((status) => ({
		source: status.source, name: status.source === UPLOADS ? 'Uploads' : (sourceInfo(status.source)?.name ?? status.name), count: status.private
	}));
}

/** A site as the consent screen lists it: how many public and private saves an app could read there. */
export interface ConsentSource { source: string; name: string; publicCount: number; privateCount: number }

/** Every site the person has saves from, biggest first. Ticked boxes are checked against this list. */
export async function consentSources(backend: SourceBackend | null): Promise<ConsentSource[]> {
	if (!backend) return [];
	const statuses = await Promise.resolve(backend.status()).catch(() => []);
	return statuses
		.filter((status) => status.documents > 0)
		.map((status) => ({
			source: status.source, name: status.source === UPLOADS ? 'Uploads' : (sourceInfo(status.source)?.name ?? status.name),
			publicCount: status.documents - status.private, privateCount: status.private
		}))
		.sort((a, b) => b.publicCount + b.privateCount - (a.publicCount + a.privateCount) || a.name.localeCompare(b.name));
}

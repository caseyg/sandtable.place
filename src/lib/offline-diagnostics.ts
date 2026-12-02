/*
 * The technical part of the Offline page: what the service worker keeps, whether Sandtable answers,
 * and the log, as HTML and as text to copy into a bug report.
 */
import type { KeptTable, KnownPerson, SyncEvent } from './offline-tables';

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const when = (iso?: string | null) => {
	if (!iso) return 'never';
	const date = new Date(iso);
	return isNaN(+date) ? esc(iso) : date.toLocaleString();
};
export const size = (bytes?: number | null) => (bytes == null ? '?' : bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : bytes > 1e3 ? `${Math.round(bytes / 1e3)} KB` : `${bytes} bytes`);

export interface WorkerStatus {
	registered?: boolean;
	controlling?: boolean;
	waiting?: boolean;
	state?: string;
	version?: string;
	commit?: string;
	branch?: string;
	build?: number;
	buildKept?: number;
	fonts?: number;
	preload?: boolean;
	pages?: { path: string; fetched?: string }[];
	error?: string;
}

export async function worker(): Promise<WorkerStatus> {
	const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
	const active = navigator.serviceWorker?.controller || registration?.active;
	if (!active) return { registered: !!registration, state: registration?.installing ? 'installing' : registration?.waiting ? 'waiting' : 'none' };
	const answer = await new Promise<WorkerStatus | null>((resolve) => {
		const channel = new MessageChannel();
		const timer = setTimeout(() => resolve(null), 3000);
		channel.port1.onmessage = (event: MessageEvent) => {
			clearTimeout(timer);
			resolve(event.data);
		};
		active.postMessage({ type: 'status' }, [channel.port2]);
	});
	return { registered: true, controlling: !!navigator.serviceWorker.controller, waiting: !!registration?.waiting, ...(answer ?? { state: 'not answering' }) };
}

export interface Reach {
	ok: boolean;
	version?: string;
	ms?: number;
	error?: string;
}

export async function reachable(): Promise<Reach> {
	const started = performance.now();
	try {
		const response = await fetch('/_app/version.json', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
		const body = (await response.json()) as { version?: string };
		return { ok: response.ok, version: body.version, ms: Math.round(performance.now() - started) };
	} catch (error) {
		return { ok: false, error: String((error as Error)?.message ?? error) };
	}
}

export interface Diagnostics {
	sw: WorkerStatus;
	net: Reach;
	who: KnownPerson | null;
	persisted: boolean | null;
	estimate: StorageEstimate | null;
	tables: KeptTable[];
	log: SyncEvent[];
}

export function technicalHtml({ sw, net, who, persisted, estimate, tables, log }: Diagnostics): string {
	const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
	const pages = sw.pages ?? [];
	const stale = sw.version && net.version && sw.version !== net.version;
	return `<h2>This device</h2>
		<dl>
			<dt>Connection</dt><dd>${navigator.onLine ? 'Browser says online' : '<span class="warn">Browser says offline</span>'}; Sandtable ${net.ok ? `<span class="ok">reached</span> in ${net.ms} ms` : `<span class="bad">not reached</span> (${esc(net.error || 'error')})`}</dd>
			<dt>Running as</dt><dd>${standalone ? 'Installed app' : 'Browser tab'}</dd>
			<dt>Signed in (last known)</dt><dd>${who ? esc(who.name || who.id) : '<span class="bad">Nobody remembered on this device: tables open read-only offline. Open Tables once while online.</span>'}</dd>
			<dt>Storage</dt><dd>${persisted ? '<span class="ok">Kept (persistent)</span>' : '<span class="warn">May be cleared by the browser</span>'}; ${estimate ? `${size(estimate.usage)} used of ${size(estimate.quota)}` : 'size unknown'}</dd>
		</dl>
		<h2>Service worker</h2>
		<dl>
			<dt>State</dt><dd>${sw.version ? `<span class="ok">Running</span>${sw.controlling ? '' : ' <span class="warn">(not controlling this page: reload)</span>'}` : `<span class="bad">${esc(sw.state || 'none')}</span>`}${sw.waiting ? ' <span class="warn">(a newer version is waiting: close and reopen the app)</span>' : ''}</dd>
			<dt>Version</dt><dd>${esc(sw.version || '?')}${sw.commit ? ` · commit <code>${esc(sw.commit)}</code>` : ''}${sw.branch ? ` (${esc(sw.branch)})` : ''}${net.version ? ` · Sandtable now: ${esc(net.version)}${stale ? ' <span class="warn">(newer on Sandtable: reopen while online to update)</span>' : ' <span class="ok">(current)</span>'}` : ''}</dd>
			<dt>Site code kept</dt><dd>${sw.build ? `${sw.buildKept} of ${sw.build} files${(sw.buildKept ?? 0) < sw.build ? ' <span class="warn">(some missing: pages may not start offline)</span>' : ''}` : '?'}</dd>
			<dt>Pages kept</dt><dd>${pages.length ? `<ul>${pages.map((page) => `<li><a href="${esc(page.path)}">${esc(page.path)}</a> <span class="muted">fetched ${when(page.fetched)}</span></li>`).join('')}</ul>` : '<span class="bad">None. Open Tables and a table in the app while online.</span>'}</dd>
		</dl>
		<h2>Tables on this device</h2>
		${tables.length ? `<ul>${tables.map((table) => `<li><a href="${table.local ? `/tables/draft?id=${esc(table.table)}` : `/tables/${esc(table.table)}`}">${esc(table.table)}</a>: ${table.local ? '<span class="warn">made on this device, not on Sandtable yet</span>' : table.unsent ? '<span class="warn">changes not sent yet</span>' : '<span class="ok">in step</span>'} <span class="muted">· changed here ${when(table.changed)} · last synced ${when(table.synced)}${table.local || pages.some((page) => page.path === `/tables/${table.table}`) ? '' : ' · <span class="warn">page not kept</span>'}</span></li>`).join('')}</ul>` : '<p class="muted">No table canvases kept yet. Each table you open (as its owner) is copied here.</p>'}
		<h2>What happened</h2>
		${log.length ? `<ul class="log">${log.map((event) => `<li><time>${when(event.at)}</time> · <strong>${esc(event.what)}</strong>${event.table ? ` · ${esc(event.table)}` : ''} <span class="muted">(${esc(event.from)})</span><br>${esc(event.detail)}</li>`).join('')}</ul>` : '<p class="muted">Nothing yet.</p>'}
		<h2>Browser</h2>
		<p class="muted">${esc(navigator.userAgent)}</p>`;
}

export function technicalText({ sw, net, who, persisted, estimate, tables, log }: Diagnostics): string {
	const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
	return [
		`Sandtable offline status, ${new Date().toISOString()}`,
		`online=${navigator.onLine} reached=${net.ok} ${net.error || ''} standalone=${standalone} who=${who ? who.id : 'none'} persisted=${persisted} usage=${estimate ? size(estimate.usage) : '?'}`,
		`sw: version=${sw.version || sw.state} commit=${sw.commit || '?'} branch=${sw.branch || '?'} controlling=${sw.controlling} waiting=${sw.waiting} server=${net.version || '?'} code=${sw.buildKept}/${sw.build} fonts=${sw.fonts} preload=${sw.preload}`,
		`pages: ${(sw.pages ?? []).map((page) => page.path).join(', ') || 'none'}`,
		`tables: ${tables.map((table) => `${table.table}${table.local ? '(made here)' : ''}${table.unsent ? '*' : ''} synced=${table.synced}`).join('; ') || 'none'}`,
		'log:',
		...log.map((event) => `  ${event.at} ${event.from} ${event.what} ${event.table || ''} ${event.detail || ''}`),
		navigator.userAgent
	].join('\n');
}

// The offline status page: reads what the service worker and the browser's database keep, with no
// framework, so it works offline (the service worker keeps this page and this file).
(() => {
	const out = document.getElementById('out');
	const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	const when = (iso) => {
		if (!iso) return 'never';
		const date = new Date(iso);
		return isNaN(date) ? esc(iso) : date.toLocaleString();
	};
	const size = (bytes) => (bytes == null ? '?' : bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`);

	const db = () =>
		new Promise((resolve) => {
			const request = indexedDB.open('sandtable-offline');
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => resolve(null);
			// Never made here yet: nothing kept. Don't create it at the wrong version.
			request.onupgradeneeded = () => {
				request.transaction.abort();
				resolve(null);
			};
		});
	const all = (database, name) =>
		new Promise((resolve) => {
			if (!database || !database.objectStoreNames.contains(name)) return resolve([]);
			const request = database.transaction(name).objectStore(name).getAll();
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => resolve([]);
		});

	const worker = async () => {
		const registration = await navigator.serviceWorker?.getRegistration().catch(() => null);
		const active = navigator.serviceWorker?.controller || registration?.active;
		if (!active) return { registered: !!registration, state: registration?.installing ? 'installing' : registration?.waiting ? 'waiting' : 'none' };
		const answer = await new Promise((resolve) => {
			const channel = new MessageChannel();
			const timer = setTimeout(() => resolve(null), 3000);
			channel.port1.onmessage = (event) => {
				clearTimeout(timer);
				resolve(event.data);
			};
			active.postMessage({ type: 'status' }, [channel.port2]);
		});
		return { registered: true, controlling: !!navigator.serviceWorker.controller, waiting: !!registration?.waiting, ...(answer || { state: 'not answering' }) };
	};

	const reachable = async () => {
		const started = performance.now();
		try {
			const response = await fetch('/_app/version.json', { cache: 'no-store' });
			const body = await response.json();
			return { ok: response.ok, version: body.version, ms: Math.round(performance.now() - started) };
		} catch (error) {
			return { ok: false, error: String(error && error.message ? error.message : error) };
		}
	};

	/** "just now", "4 min ago", or the time. */
	const ago = (iso) => {
		if (!iso) return '';
		const ms = Date.now() - new Date(iso).getTime();
		if (isNaN(ms)) return '';
		if (ms < 60_000) return 'just now';
		if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min ago`;
		return new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
	};

	/** What the last try at sending a table came to, in words. */
	const lastTry = (event) => {
		if (!event) return '';
		const when = ago(event.at);
		if (event.what === 'sent' || event.what === 'made-on-sandtable') return `Sent ${when}`;
		if (event.what === 'merged') return `Merged with changes made elsewhere, ${when}`;
		if (event.what === 'offline') return `Last try: no connection, ${when}`;
		if (event.what === 'failed') return `Last try didn’t work, ${when}: ${String(event.detail || '').replace(/^sending from \S+: /, '').replace(/^(kept on device|not kept[^;]*); /, '')}`;
		if (event.what === 'changed' || event.what === 'made-here') return `Changed here ${when}`;
		return '';
	};

	const hrefOf = (table) => (table.local ? `/tables/draft?id=${esc(table.table)}` : `/tables/${esc(table.table)}`);
	const nameOf = (table) => esc(table.name || `Table ${table.table}`);

	/** What's waiting to send, each with how its last try went. */
	const outbox = (waiting, log) => {
		const latest = (table) => log.find((event) => event.table === table && ['sent', 'made-on-sandtable', 'merged', 'offline', 'failed', 'changed', 'made-here'].includes(event.what));
		const rows = waiting
			.sort((a, b) => String(b.changed).localeCompare(String(a.changed)))
			.map((table) => {
				const note = lastTry(latest(table.table));
				return `<li><a href="${hrefOf(table)}">${nameOf(table)}</a><br><span class="warn">${table.local ? 'New table, made here' : 'Changed here'}</span>${note ? ` <span class="muted">· ${esc(note)}</span>` : ''}</li>`;
			})
			.join('');
		return `<section aria-labelledby="outbox-heading"><h2 id="outbox-heading">Outbox</h2>
			<p class="muted">Tables you made or changed without a connection. Sandtable sends them from any page once this device is online again.</p>
			${rows ? `<ul class="tables">${rows}</ul>` : '<p class="outbox-empty">Nothing is waiting to be sent.</p>'}</section>`;
	};

	/** Tables kept here and up to date, for opening offline. */
	const kept = (tables) => {
		const rows = tables
			.sort((a, b) => String(b.synced).localeCompare(String(a.synced)))
			.map((table) => `<li><a href="${hrefOf(table)}">${nameOf(table)}</a><br><span class="ok">Up to date</span>${table.synced ? ` <span class="muted">· synced ${ago(table.synced)}</span>` : ''}</li>`)
			.join('');
		return `<section aria-labelledby="kept-heading"><h2 id="kept-heading">Ready to open offline</h2>
			${rows ? `<ul class="tables">${rows}</ul>` : '<p class="muted">None yet. Each table you open while online is kept here.</p>'}</section>`;
	};

	let unsentCount = 0;

	let text = '';

	const render = async () => {
		const [sw, net, database, persisted, estimate] = await Promise.all([
			worker().catch((error) => ({ error: String(error) })),
			reachable(),
			db(),
			navigator.storage?.persisted?.().catch(() => null) ?? null,
			navigator.storage?.estimate?.().catch(() => null) ?? null
		]);
		const tables = (await all(database, 'tables')).filter((table) => !table.movedTo);
		const log = (await all(database, 'log')).slice(-60).reverse();
		let who = null;
		try {
			who = JSON.parse(localStorage.getItem('sandtable-who') || 'null');
		} catch {}
		const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
		const unsent = tables.filter((table) => table.unsent);
		const pages = sw.pages || [];
		const tablePages = pages.filter((page) => /^\/tables\/./.test(page.path));
		const stale = sw.version && net.version && sw.version !== net.version;

		const summary = !net.ok
			? `<p class="status warn"><strong>Offline.</strong> ${unsent.length ? `${unsent.length === 1 ? '1 table is' : `${unsent.length} tables are`} saved on this device and will send when you’re back online.` : 'Everything is saved on this device, and nothing is waiting to send.'}</p>`
			: unsent.length
				? `<p class="status warn"><strong>Online, ${unsent.length === 1 ? '1 table' : `${unsent.length} tables`} waiting to send.</strong> Sandtable sends ${unsent.length === 1 ? 'it' : 'them'} from any page within half a minute; if not, each one below says why.</p>`
				: '<p class="status ok"><strong>All synced.</strong> Everything kept here is also on Sandtable.</p>';

		unsentCount = unsent.length;
		out.innerHTML = `<section aria-labelledby="keep-heading">
			<h3 id="keep-heading">Kept on this device</h3>
			<p class="muted">Sandtable keeps the tables you open as their owner on this device, with the pages to open them. Offline you can open and change them and start new ones, and what you change waits in the outbox. Signing out removes all of it.</p>
			${summary}
		</section>
		${outbox(unsent, log)}
		${kept(tables.filter((table) => !table.unsent))}`;
		document.getElementById('technical').innerHTML = `<h2>This device</h2>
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
			<dt>Site code kept</dt><dd>${sw.build ? `${sw.buildKept} of ${sw.build} files${sw.buildKept < sw.build ? ' <span class="warn">(some missing: pages may not start offline)</span>' : ''}` : '?'}</dd>
			<dt>Pages kept</dt><dd>${pages.length ? `<ul>${pages.map((page) => `<li><a href="${esc(page.path)}">${esc(page.path)}</a> <span class="muted">fetched ${when(page.fetched)}</span></li>`).join('')}</ul>` : '<span class="bad">None. Open Tables and a table in the app while online.</span>'}</dd>
		</dl>
		<h2>Tables on this device</h2>
		${tables.length ? `<ul>${tables.map((table) => `<li><a href="${table.local ? `/tables/draft?id=${esc(table.table)}` : `/tables/${esc(table.table)}`}">${esc(table.local ? table.name || table.table : table.table)}</a>: ${table.local ? '<span class="warn">made on this device, not on Sandtable yet</span>' : table.unsent ? '<span class="warn">changes not sent yet</span>' : '<span class="ok">in step</span>'} <span class="muted">· changed here ${when(table.changed)} · last synced ${when(table.synced)}${table.local || pages.some((page) => page.path === `/tables/${table.table}`) ? '' : ' · <span class="warn">page not kept</span>'}</span></li>`).join('')}</ul>` : '<p class="muted">No table canvases kept yet. Each table you open (as its owner) is copied here.</p>'}
		<h2>What happened</h2>
		${log.length ? `<ul class="log">${log.map((event) => `<li><time>${when(event.at)}</time> · <strong>${esc(event.what)}</strong>${event.table ? ` · ${esc(event.table)}` : ''} <span class="muted">(${esc(event.from)})</span><br>${esc(event.detail)}</li>`).join('')}</ul>` : '<p class="muted">Nothing yet.</p>'}
		<h2>Browser</h2>
		<p class="muted">${esc(navigator.userAgent)}</p>`;
		database?.close();

		text = [
			`Sandtable offline status, ${new Date().toISOString()}`,
			`online=${navigator.onLine} reached=${net.ok} ${net.error || ''} standalone=${standalone} who=${who ? who.id : 'none'} persisted=${persisted} usage=${estimate ? size(estimate.usage) : '?'}`,
			`sw: version=${sw.version || sw.state} commit=${sw.commit || '?'} branch=${sw.branch || '?'} controlling=${sw.controlling} waiting=${sw.waiting} server=${net.version || '?'} code=${sw.buildKept}/${sw.build} fonts=${sw.fonts} preload=${sw.preload}`,
			`pages: ${pages.map((page) => page.path).join(', ') || 'none'}`,
			`tables: ${tables.map((table) => `${table.table}${table.local ? '(made here)' : ''}${table.unsent ? '*' : ''} synced=${table.synced}`).join('; ') || 'none'}`,
			'log:',
			...log.map((event) => `  ${event.at} ${event.from} ${event.what} ${event.table || ''} ${event.detail || ''}`),
			navigator.userAgent
		].join('\n');
	};

	document.getElementById('refresh').addEventListener('click', () => void render());
	document.getElementById('copy').addEventListener('click', async () => {
		const said = document.getElementById('copied');
		try {
			await navigator.clipboard.writeText(text);
			said.textContent = 'Copied.';
		} catch {
			said.textContent = 'Couldn’t copy here.';
		}
	});
	// Removing everything: the canvases and log, the kept pages and who was signed in. Sandtable's own
	// code stays, so the site still opens. Same as signing out (`forgetDevice` in src/lib/offline-tables.ts).
	const dialog = document.getElementById('confirm');
	document.getElementById('remove').addEventListener('click', () => {
		document.getElementById('confirm-text').textContent = unsentCount
			? `${unsentCount === 1 ? '1 table has' : `${unsentCount} tables have`} changes that haven’t reached Sandtable yet, and ${unsentCount === 1 ? 'it' : 'they'} will be lost. The tables, pages and sign-in kept here go; your tables on Sandtable stay.`
			: 'The tables, pages and sign-in kept here go. Your tables on Sandtable stay.';
		dialog.showModal();
	});
	dialog.addEventListener('close', async () => {
		if (dialog.returnValue !== 'remove') return;
		try {
			localStorage.removeItem('sandtable-who');
		} catch {}
		await new Promise((resolve) => {
			const request = indexedDB.deleteDatabase('sandtable-offline');
			request.onsuccess = request.onerror = request.onblocked = resolve;
		});
		try {
			for (const key of await caches.keys()) if (key.startsWith('sandtable-pages')) await caches.delete(key);
		} catch {}
		await render();
		out.insertAdjacentHTML('afterbegin', '<p class="status ok" role="status"><strong>Removed.</strong> Nothing of yours is kept on this device now.</p>');
	});
	addEventListener('online', () => void render());
	addEventListener('offline', () => void render());
	void render();
})();

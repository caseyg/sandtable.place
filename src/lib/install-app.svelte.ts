/*
 * Installing Sandtable as an app, from a button of our own. The browser always asks the person
 * before anything is installed. Two ways in, best first:
 *
 * - `navigator.install()` (the Web Install API), where the browser has it.
 * - The `beforeinstallprompt` event (Chrome, Edge): the browser says it could install the site,
 *   and the event can open its install dialog once. It fires soon after a page loads, often before
 *   the page that shows the button is open, so the layout starts listening on every page.
 *
 * Neither exists on Apple's browsers. There, `manual` says where the browser's own way is, and the
 * account page tells the person: Share, then Add to Home Screen on iPhone and iPad (any browser
 * there, since iOS 16.4), and File, then Add to Dock in Safari on a Mac (Safari 17). Firefox has
 * neither, so nothing is shown there.
 */

interface InstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type Installer = Navigator & { install?: () => Promise<unknown> };

class InstallState {
	/** The browser's single-use offer to install, while it stands. */
	#offer = $state<InstallPromptEvent | null>(null);
	/** Whether this page is running as the installed app, in its own window. */
	standalone = $state(false);
	/** Whether the app was installed while this page was open. */
	installed = $state(false);
	#webInstall = $state(false);
	/** Where this browser installs from its own menus, when no button of ours can. */
	manual = $state<'ios' | 'mac-safari' | null>(null);

	/** Whether a press of the button can install, right now. */
	get available(): boolean {
		return !this.standalone && !this.installed && (this.#webInstall || this.#offer !== null);
	}

	/** Starts listening; called once, from the layout. Returns what stops it. */
	watch(): () => void {
		this.#webInstall = typeof (Navigator.prototype as Installer).install === 'function';
		const agent = navigator.userAgent;
		// iPadOS reports itself as a Mac; a touch screen gives it away.
		const ios = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
		const macSafari = !ios && /Macintosh/.test(agent) && /Version\/\d+.*Safari/.test(agent) && !/Chrome|Chromium|Edg|Firefox/.test(agent);
		this.manual = ios ? 'ios' : macSafari ? 'mac-safari' : null;
		const mode = matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)');
		const showMode = () => (this.standalone = mode.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
		showMode();
		const offered = (event: Event) => {
			// Keep the browser from showing its own banner; the account page offers it instead.
			event.preventDefault();
			this.#offer = event as InstallPromptEvent;
		};
		const done = () => {
			this.installed = true;
			this.#offer = null;
		};
		addEventListener('beforeinstallprompt', offered);
		addEventListener('appinstalled', done);
		mode.addEventListener('change', showMode);
		return () => {
			removeEventListener('beforeinstallprompt', offered);
			removeEventListener('appinstalled', done);
			mode.removeEventListener('change', showMode);
		};
	}

	/**
	 * Opens the browser's install dialog. Call it straight from a click: the browser only allows it
	 * during one. Resolves to what happened; throws only for a failure worth logging.
	 */
	async install(): Promise<'installed' | 'dismissed'> {
		if (this.#webInstall) {
			try {
				await (navigator as Installer).install!();
				this.installed = true;
				return 'installed';
			} catch (error) {
				if ((error as Error).name === 'AbortError') return 'dismissed';
				throw error;
			}
		}
		const offer = this.#offer;
		if (!offer) return 'dismissed';
		// The offer works once; a new one arrives as another event if the browser makes it.
		this.#offer = null;
		await offer.prompt();
		const { outcome } = await offer.userChoice;
		if (outcome === 'accepted') this.installed = true;
		return outcome === 'accepted' ? 'installed' : 'dismissed';
	}
}

export const installApp = new InstallState();

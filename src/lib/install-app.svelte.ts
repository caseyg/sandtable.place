/*
 * Installing Sandtable as an app, from a button of our own. The browser always asks the person
 * before anything is installed. Two ways in, best first:
 *
 * - `navigator.install()` (the Web Install API), where the browser has it.
 * - The `beforeinstallprompt` event (Chrome, Edge): the browser says it could install the site,
 *   and the event can open its install dialog once. It fires soon after a page loads, often before
 *   the page that shows the button is open, so the layout starts listening on every page.
 *
 * Where neither exists (Safari, Firefox) no button is shown; those browsers have their own
 * "Add to Home Screen" or "Add to Dock" in their menus.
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

	/** Whether a press of the button can install, right now. */
	get available(): boolean {
		return !this.standalone && !this.installed && (this.#webInstall || this.#offer !== null);
	}

	/** Starts listening; called once, from the layout. Returns what stops it. */
	watch(): () => void {
		this.#webInstall = typeof (Navigator.prototype as Installer).install === 'function';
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

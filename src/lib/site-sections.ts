export type Section = 'home' | 'tables' | 'account' | 'admin' | 'data';

/**
 * Sandtable's top-level places, in the order the nav shows them. The nav and the ⌘K palette's
 * "Go to" both read this, so a new place shows up in both.
 */
export const SECTIONS: { id: Section; href: string; label: string; icon: string; keywords: string[]; /** Who sees it. */ for?: 'signed-in' | 'admin'; /** Shown in the nav as its emoji alone; the label is still read aloud. */ iconOnly?: boolean; /** Left out of the nav row, though still in the palette's "Go to". */ notInNav?: boolean }[] = [
	{ id: 'home', href: '/', label: 'Sandtable', icon: '⏳', keywords: ['home', 'about'] },
	{ id: 'tables', href: '/tables/', label: 'Tables', icon: '🗂️', keywords: ['canvas', 'boards', 'collections', 'tldraw'] },
	{ id: 'data', href: '/about/data/', label: 'Your data', icon: '🔐', keywords: ['privacy', 'export', 'delete', 'what is read'] },
	{ id: 'admin', href: '/admin/', label: 'Admin', icon: '🛠️', keywords: ['invites', 'people', 'sign-up'], for: 'admin', notInNav: true }
];

/** The places someone sees. Admin is reached from the account page and the ⌘K palette, not the nav. */
export const visibleSections = (who: { signedIn: boolean; admin: boolean }) => SECTIONS.filter((section) => !section.for || (section.for === 'signed-in' ? who.signedIn : who.admin));

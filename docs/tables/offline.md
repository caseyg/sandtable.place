# Tables offline

Sandtable installs as an app (manifest, `src/service-worker.ts`) and its owner's tables open and
change without a connection. Only web primitives: the Cache API in the service worker for pages and
code, IndexedDB for canvases (`src/lib/offline-tables.ts`). No sync library: tldraw's canvas is
already records by id, which is all a merge needs.

## What is kept on the device

- **Code**: the whole current build, when the service worker installs (only changed files download).
- **Pages**: `/tables` and each `/tables/<id>` opened, network first, the kept copy only when the
  network fails. In the installed app the list also asks the worker to keep the 12 latest of your own
  tables (`keep-pages`, skipped for tables unchanged since kept). A new build re-fetches kept pages.
- **Canvases**: each table its owner opens, in IndexedDB under `<person>:<table>`, with `base` (the
  canvas as last in step with Sandtable), `synced` (the table's `updated` then) and `unsent`.
- **Who**: name and id of whoever was last signed in (localStorage), never the session or CSRF token.

Signing out deletes the database, the kept pages and the remembered person (`forgetDevice`).

## Saving and catching up

Each save writes the canvas to IndexedDB first, then `PUT`s it. A save that can't reach Sandtable
leaves the copy `unsent` and the top bar says “Offline: kept on this device”. It goes up when the
browser fires `online`, when the app comes back to the front, or the next time the table opens.
iOS has no Background Sync, so nothing goes up while Sandtable is closed.

Catching up reads the table first. If it changed elsewhere since `synced`, `mergeCanvases` takes
each record changed here since `base` from this device and every other record from Sandtable, so
both sides' additions stay; where both changed one record this device wins. The merged canvas is
shown and saved with `keep: true`, so what it replaced stays in the table's history.

A table page opens with the device copy when it is `unsent`, or in step with a newer save than the
page it was given (a kept page can be older than the last change).

## iOS

Add to Home Screen (Share menu; in the ··· menu on iOS 26) installs it; the account page says so on
iPhone and iPad, and “File > Add to Dock” in Safari on a Mac. iOS ignores `display_override`,
`background_color`, shortcuts and maskable icons, uses `apple-touch-icon`, and shows launch screens
only from `apple-touch-startup-image` links with `apple-mobile-web-app-capable` (`static/icons/splash/`).
The installed app asks for persistent storage (`navigator.storage.persist`) so Safari doesn't clear it.

## New tables offline

Pressing New table without a connection starts the table on the device: a `local-` id, kept in IndexedDB with `local: true` and its name. It opens at `/tables/draft?id=local-…`, a prerendered page (`routes/tables/draft`, no server load) that the service worker keeps with the shell; it renders the ordinary table page from the device copy. Once Sandtable can be reached, the table's page (on its next save, or when the connection comes back) or the list of tables makes it with `POST /api/tables` (name and canvas), moves the device copy to the new id, leaves a `movedTo` note under the old one (so an old `draft?id=` link goes on to the real table), and the page's address changes to `/tables/<id>/` without a reload. Calls, voice and transcripts stay off on such a table until it is reopened at its real address.

## Local first

- **New table** is always made on the device first (`startLocalTable`, with an id from `newTableId`) and opens at once at `/tables/draft?id=`; its page gives it to Sandtable straight away with the same id (`POST /api/tables` takes a proposed `id`; sending it again returns the table already made), and the address becomes `/tables/<id>/`.
- **Any page sends** what is waiting (`$lib/offline-sync.svelte.ts`, started by the root layout): unsent changes merged as a table's page does, and tables made here. The open table's page sends its own. Requests give up after 5 seconds, since Wi-Fi with no internet can hang rather than fail.
- **Sync status** shows on every page but a table's (`components/offline/SyncStatus.svelte`), and opens the offline status page.
- **Pages** we keep answer from the network if it answers within 2.5 seconds, else from the device. A table with no kept page but a canvas on the device opens from that (the service worker redirects to the draft page).
- **Never over a newer table**: a table's first save in a page reads the table from Sandtable and merges if it changed there since (`catchingUp` starts true).
- Add is hidden offline.
- **Calls**: changes made offline also go into a call's live room if one is on at the table (see `docs/tables/calls.md`).

## Searching the list of tables

The box on `/tables` filters both lists as you type, through each table's name and everything on it (blocks' titles and excerpts, notes, text, areas, transcripts), and says under each card where it matched (`$lib/table-words`). What each table says is kept in the same database's `words` store, keyed by table with the `updated` it was read at; opening the list fetches only changed tables' words (`GET /api/tables?words=<ids>`, 50 at a time, your own tables and anyone's published), so it searches offline. Tables changed here and not sent, or made here, are searched from their device copy. Matching is `includes` on folded text (lower case, no accents), every typed word somewhere on the table; no index or library. `/` focuses the box, Escape empties it, and the search is kept in the address (`?q=`).

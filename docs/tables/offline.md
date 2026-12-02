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

# Table history

A table keeps versions of its canvas as it is changed. History mode (the document menu beside the table's name, or the right-click menu) plays them back along a slider in place of the tools, and brings any one back: over the table, or as a new table. It is the owner's alone.

## What is kept, and when

Tables are not synced live: the open page saves the whole canvas a moment after each change, and the last save wins. History hangs off that save. Every writer of a canvas goes through `writeTableDocument` (`src/lib/server/tables.ts`): the page's `PUT /api/tables/[id]`, and the Claude connector's saved changes and view saves.

- When a save replaces a canvas, the canvas it replaces is kept as a version, stamped with when it was saved. So the versions trail the table by one save, and the table as it is now is always the last point on the slider.
- While a table is being changed, a version is kept at most every 20 seconds (`VERSION_INTERVAL_MS`), tracked by `versioned` on the table's own object, so most saves read and write nothing extra.
- A canvas the same as the last version is not kept again.
- Bringing a version back saves with `keep: true`, which keeps the canvas being replaced whatever the time. Restoring never loses what was there.

## How it is stored

Under `tables/history/<id>/` in the `PUBLISHING_STATE` bucket:

- `index.json`: the versions, oldest first (`at`, which segment and step, how many records).
- `<n>.json`: a segment, one whole canvas and then each later version as what changed (records put and removed, by id).

A segment starts afresh after 60 steps or 1.5 MB. Past 100 segments (about 6,000 versions) the oldest are dropped. A change of a few blocks costs a few kilobytes, so an hour of steady editing is one or two whole canvases plus small steps; playing back reads a segment per 60 versions rather than an object per version.

Keeping a version reads and writes one segment and the index. A failure there is logged and never stops the save.

## Reading it

`GET /api/tables/[id]/history` (owner only) lists the versions; `?segment=n` returns one segment. The page works out canvases itself with `historyReader` (`src/lib/table-history.ts`), which keeps the segments it has read and steps from the last canvas it made.

## History mode

`TableHistoryBar` (Storybook `Tables/TableHistoryBar`, on `ui/FloatingBar` and `ui/Slider`) takes the place of `TableControls`. The canvas shows a version through `TableApi.showVersion`, which loads it as a change from outside, read-only, and stops the canvas reporting changes, so nothing shown is ever saved. `showVersion(null)` puts the table back. `adoptVersion` makes a version the table, which the page then saves. The chat can't change the table while history is open.

The demo (`?owner=demo`) keeps a few segments in localStorage through the same code, so the slider can be tried without signing in.

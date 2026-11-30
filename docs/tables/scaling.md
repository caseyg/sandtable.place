# Tables: scaling to large boards

29 November 2026. What limits large tables, measured, and the plan for them. Step 1 is built; the measurements below are from before it. Rerun them with `utils/table-bench.cjs`.

## Short version

- The iPhone crashes were not about size. Both tables were small, and the cause was arrows stored far from where they draw (fixed in PR 390). So there is no evidence yet of a size wall on the phone.
- Today's boards are small. Of 43 saved tables the largest holds 204 things (93 blocks, 103 arrows); the middle one holds 19.
- Made-up boards built from copies of real ones stay usable on a desktop up to about 2,000 things and get slow at 4,000. In a phone-sized, slowed-down browser they are sluggish from about 1,000.
- Cost grows with everything on the board, not with what is on screen. tldraw hides far-away things but still keeps each one alive, and some of the site's own code walks the whole board on every move.
- Recommendation: do steps 1 and 2 below, then open a 1,000-thing test table on Casey's phone before choosing among the rest. That should make boards of roughly 1,000 things comfortable. Boards well past 2,000 need step 5 (splitting).

## What was measured

Made-up boards: copies of three real tables (Readwise cards, an Are.na force map, a mixed Raindrop board) tiled side by side, about half blocks and half arrows. Opened in Chromium from the dev server.

Phone-sized screen, processor slowed 4x:

| Things | Saved size | Time to open | Page elements | Script memory | Frame while panning, zoomed in |
|---|---|---|---|---|---|
| 139 | 0.1 MB | 7 s | 5,800 | 34 MB | 17 ms |
| 609 | 0.6 MB | 14 s | 15,500 | 58 MB | 33 ms |
| 1,079 | 1.0 MB | 15 s | 28,900 | 90 MB | 83 ms |
| 2,019 | 2.0 MB | 26 s | 52,100 | 154 MB | 133 ms |
| 4,103 | 4.0 MB | 56 s | 94,400 | 252 MB, 421 MB after panning | 267 ms |

Desktop, full speed: 2,019 things open in 6 s and pan at 17 ms a frame zoomed in, 33 ms zoomed out. 4,103 things open in 9 s and pan at 50 ms.

A smooth frame is 17 ms. Read these as a shape, not as promises:

- This is the dev build, which tldraw's docs say is slower than production. Real times will be better.
- Chromium is not Safari. The phone's real limit is memory, mostly decoded pictures and layers, and that cannot be measured here. The last crash taught the same lesson.
- The made-up boards answered every picture with one small file, so picture memory is understated.

## What was found in the code

1. **Far-away things are hidden, not removed.** tldraw sets `display: none` on things out of view (its "culling") but every block still has its React part, its Svelte card and its page elements from the moment the board opens. Opening cost follows the whole board.
2. **A board opens zoomed out to fit, which is the worst case.** Everything is in view, so nothing is hidden. On a phone tldraw's smallest zoom (5%) could not even fit the 600-thing board.
3. **The site's own code walks the whole board on small events.** In a profile of panning a 2,000-thing board, about a fifth of the working time was the site's: the "table state" reaction in `TableEditor.tsx` rebuilds the list of every block's address, and `areaStacks.ts` re-settles every area after every operation. The rest was tldraw's own bookkeeping for its reactive values.
4. **Every change copies the whole board.** `onChange` calls `getSnapshot` for each change (each step of a drag), and 1.2 s after edits stop the whole board is sent to the server. At 4,000 things that is 4 MB a save.
5. **The board travels inside the page.** The table's document is part of the page's server data, so a 4 MB board is 4 MB of HTML, then copied twice more in the browser.
6. **Pictures dropped from a device are stored inside the board as text.** No asset store is set, so tldraw inlines them. One table is 847 KB, of which 808 KB is a single picture. These also bypass tldraw's picture sizing.
7. **Block pictures load lazily, which is good,** but they load at whatever size the source serves. Only whole-page screenshots have sized copies (PR 365).
8. **tldraw stops adding at 4,000 things a page** by default (`maxShapesPerPage`). It can be raised.

Arrows by themselves were not the problem: a 1,000-block board with no arrows was only a little faster than a mixed one.

A local trial of "lazy cards" (a block draws its card only when in view and larger than 24 px on screen, otherwise a flat box) cut page elements by 60% and script memory by 10 to 20%, but did not make opening or panning faster in Chromium. So card drawing is not where the time goes; it may still matter for Safari's memory.

## What tldraw says

From the performance and culling pages bundled with tldraw 5.6:

- Culling is automatic and the main tool. Leave it on.
- Use `getEfficientZoomLevel()` (steady while the view moves, on boards over 500 things) rather than `getZoomLevel()` in shapes.
- Simplify shapes when they are small on screen.
- Pictures: give tldraw an asset store whose `resolve` returns a copy sized for the zoom and the screen.
- Batch changes with `editor.run()`. Avoid animating many shapes.
- Measure with a production build.
- tldraw draws with page elements (HTML and SVG). It has no WebGL drawing for shapes; its WebGL work is for backgrounds only.

## The plan, ranked

### 1. Stop the site's own whole-board work (small, low risk)

- Make the "table state" reaction and the area settling touch only what changed.
- Take the snapshot when saving, not on every change.
- Raise the 4,000 cap deliberately (now 20,000).
- Keep the benchmark in the repo (`utils/table-bench.cjs`), so the numbers are repeatable.

Built. In the same profile the site's share of panning time fell from about 400 ms to about 30 ms, and a frame while panning zoomed in on the slowed phone went from 83 to 67 ms at 1,000 things and from 133 to 100 ms at 2,000.

Not built: letting a board zoom out past 5% so it always fits. Tried, it doubled the time to open on a phone (15 to 29 s at 1,000 things), because with everything in view every card is drawn at once. It belongs with step 3, where far-away cards are drawn as flat boxes.

Tradeoff: none to speak of. Gain: about a fifth of panning time on big boards, more while dragging.

### 2. Pictures at the right size, kept outside the board (medium)

- Give tldraw an asset store: dropped pictures go to R2 (kept-pictures already does this for saves), and `resolve` asks for a copy sized to the zoom.
- Serve sized copies for all block pictures, as screenshots already have.
- Move existing inlined pictures out of saved boards.

Built for pictures set down from a device (`$lib/table-assets`, `canvas/tableAssets.ts`, `/api/tables/assets/<name>`): they are kept in the bucket under the SHA-256 of what they hold, with one 640 px copy drawn in the browser (nothing on the site resizes them, so Cloudflare Images isn't used), and tldraw is given the copy while a picture is drawn small. A table that still holds pictures inside itself has them moved when the owner next opens it; the one such table went from 847 KB to 38 KB in a local trial. Anyone who knows a file's name can read it, as with any published table's pictures; names can't be guessed.

Not built: sized copies of block pictures that come from other sites (Are.na, Readwise, link previews). Those need something to resize them, which means Cloudflare Images (billed per picture) or copies made as each is first seen. That is a spending choice for Casey.

Tradeoff: a one-off migration of saved boards; Cloudflare Images use needs watching (zone transforms are off, so copies would be made once and kept). Gain: this is the most likely real limit on the phone, since decoded pictures are what Safari runs out of room for. It also shrinks saves.

### 3. Draw less when far away (medium, gain unproven)

- A block smaller than about 24 px on screen draws as a flat box; a card is made only when first seen.
- Further out still, show one picture of the whole board (the wireframe the server already draws) until the zoom rests.

Tradeoff: a visible switch as you zoom, and care needed where blocks measure themselves. Gain: far fewer page elements; no speed gain in Chromium, possibly a memory gain in Safari. Decide after the phone test.

### 4. Load and save in pieces (larger)

- Fetch the board separately from the page, so the page appears at once.
- Save what changed instead of the whole board. The history already stores changes this way.

Tradeoff: the save path is where data loss would come from, so it needs careful tests. Gain: needed once boards pass about 1,000 things, especially on a phone connection.

### 5. Split very large boards (larger, changes how boards work)

- A block that stands for another table and opens it, and "open this area as its own table".
- Or tldraw pages inside one table (up to 40).

Tradeoff: arrows cannot cross between boards or pages, and search, chat and history need to follow. Gain: the only route well past 2,000 to 4,000 things with tldraw, because its per-thing bookkeeping remains whatever else is done.

### Not recommended

- **Replacing tldraw or adding a WebGL renderer.** Cards are HTML by design (posts, source cards, embeds). A WebGL canvas would mean redrawing every card type and losing text selection and links.
- **Pictures in place of offscreen cards.** Offscreen cards already cost nothing to paint. The useful version of this idea is step 3.

## Recommendation

Do 1 and 2. Then put a made-up 1,000-thing draft table on the live site and open it on Casey's phone; that is the measurement that counts. If it is comfortable, stop there until boards approach that size. If the phone struggles, do 3. Plan 4 when a real board passes about 1,000 things, and 5 when one is heading past 2,000.

## Sources

- tldraw performance: https://tldraw.dev/sdk-features/performance
- tldraw culling: https://tldraw.dev/sdk-features/culling
- tldraw assets: https://tldraw.dev/sdk-features/assets
- tldraw 4.4 release notes (spatial index, canvas indicators): https://tldraw.dev/releases/v4.4.0

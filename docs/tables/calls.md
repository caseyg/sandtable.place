# Calls on tables

A table's page can hold a call: Casey and up to three guests, with sound, optional video, the table changed by everyone at once, and Casey's voice note writing down what each person says.

## Who can join

- **The owner**, signed in. The call button sits under the navigation at the top right of a table.
- **Guests the owner invites.** On a call, **Invite** copies a link (`POST /api/tables/[id]/invite`) of one of two kinds: **to edit**, whose holder changes the table by hand with everyone on the call, or **to view**, whose holder talks and watches (the call role `viewer`). Whoever opens it within a day sees the table (a draft too) and can join its calls; their browser keeps the invitation for a week. An invitation is a table pass with `call: true` and `callEdit` for the kind (`src/lib/server/table-pass.ts`). It gives no way to change the table through the site's API.
- Nobody else. A visitor without an invitation sees no call controls, and the room refuses the connection.

## Ending a call, removing someone

Both are the owner's alone; the room ignores them from anyone else.

- **End call for everyone** (the leave button's menu, when others are on the call) sends `call:end`. The room takes everyone off the call and tells each page `call:ended`; invitations still work, so a new call can start.
- **Remove access** (the ⋯ on a person's tile) sends `call:remove` with their id. The Worker tells the room which invitations each guest's browser holds, by the names they are stored under (`heldPasses`, the header `x-call-passes`; hashes, never the passes). The room first deletes those passes and the links they were kept from (`revokePasses`), so nothing of theirs can come back, then closes every call line made on them (`call:removed`, close code 4403) and asks the table's `TableRoom` to close their sync connections (`DELETE`, with the same names). Their page reloads, and a draft table answers 404. Other guests are untouched, even ones who opened the same link; nobody new can open it.

A call holds four people (`CALL_CAPACITY`). Every pair is connected directly, which browsers manage for a handful and no more.

## How it connects

Sound and pictures go straight between the browsers (WebRTC, peer to peer). Nothing of a call passes through the site or is stored.

- **Signalling** is a second connection to the page's `CursorRoom` Durable Object (`/parties/cursors/<page>?call=1`). `cursorRequest` (`src/lib/server/cursors/route.ts`) lets it through only for the owner or an invited guest and tells the room which in a header the browser can't set. The room says who is on the call and passes offers between them (`src/lib/server/cursors/room.ts`); the message rules are `src/lib/call.ts`.
- **Each pair** is a `PeerLink` (`src/lib/call-peer.ts`). Only the side whose id sorts first ever makes an offer, and it sets up sound, video and a data channel in that first offer. Switching a microphone or camera only swaps a track (`replaceTrack`), so nothing is negotiated twice.
- **The page's call** is `Call` (`src/lib/call.svelte.ts`), drawn by `call/CallDock` and `call/CallTile` (Storybook `Tables/Call`; "Two people, live" runs a real call between two stand-ins on one page).
- **Network servers** come from `GET /api/tables/[id]/call` (`src/lib/server/call.ts`): Cloudflare's free STUN server always, and Cloudflare's TURN relay when the Worker has `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`. Without the relay, two people whose networks block direct connections can't hear each other. The relay shares Cloudflare Realtime's free 1,000 GB a month, then costs $0.05 per GB.

Cloudflare's docs recommend RealtimeKit or the Realtime SFU for larger meetings. Those route everyone's media through Cloudflare and are billed by the participant-minute; they are the step up if calls outgrow four people.

## Changing the table together

While on a call, everyone changes the table by hand at once, through tldraw sync.

- Each table has a `TableRoom` Durable Object (`src/lib/server/tables/sync-room.ts`, binding `TABLE_SYNC`), which wraps tldraw's `TLSocketRoom`. `tableSyncRequest` in `worker.mjs` admits the owner and invited guests at `/parties/table-sync/<table>`.
- The canvas keeps its own store and puts tldraw's sync client on it for the length of the call (`tables/canvas/tableSync.ts`, `TableApi.sync`).
- The room holds the table in memory and saves nothing. The owner's page gives it the table as it stands (`POST`) before connecting, and goes on saving the table exactly as before, guests' changes included. When the owner's page leaves, the room closes; a guest's canvas stops where it was and becomes read-only again when they leave the call.
- The room checks records against the same schema as the canvas (`src/lib/table-shape-schema.ts`; `tests/table-sync.test.ts` holds them together). A block shape whose props change needs its migration there.
- A viewer's canvas stays read-only and is connected to the room read-only (`isReadonly`), so it shows every change live and can make none.
- A guest's canvas has the drawing tools and the Add menu's public search. Publishing, history, tags, renaming and voice notes stay the owner's.

## Following someone's view

Anyone on a table's page can follow what another person there sees, on a call or not.

- Every table page tells the page's `CursorRoom` what it sees: its canvas's camera and the size of its view (a `view` message, `src/lib/cursors.ts`, at most ten a second). The room keeps it on the visitor's cursor and passes it on like a pointer's position.
- The layout's `CursorPresence` holds that connection; the table's page reads who is there through `src/lib/here.svelte.ts`.
- The canvas turns each person into one of tldraw's own presence records (`tables/canvas/follow.ts`), with no pointer, so tldraw draws nothing for them, and the following is tldraw's `startFollowingUser`: it eases to their view, fits it inside this window, and lets go at the first pan or zoom here.
- To follow: press a person's dot beside "others here" (`cursors/PresencePeople`), or their tile on a call (`call/CallTile`). Pressing again stops. The canvas is ringed in their color meanwhile.
- On a call, each person tells the room which of the page's cursors is theirs (`cursor` on `call:join` and `call:state`), which is how a tile finds a view.
- Two people never follow each other: when the person followed starts following back, whoever was following first stops (`yields`).
- Someone who has hidden live cursors has no connection to the room, so they can neither follow nor be followed.

## Voice notes for everyone on the call

When the owner's voice note is on during a call, each guest is written down too (`src/lib/call-voices.svelte.ts`).

- It all happens on the owner's page. Each guest's sound arrives on its own connection, so each gets a `VoiceNotes` session of its own, listening to that stream through the same speech model (`streamSource`). Guests' browsers send nothing but their call.
- A guest's notes carry their name (`meta.by` on the block), and the chat kept for the voice note says who spoke.
- Guests' words are notes. Whether they are followed as commands too is the owner's choice, **Follow guests' commands** in the voice note's menu, off by default. A viewer's words are never followed as commands, since a command changes the table.
- Changes from different speakers are set down one at a time (`inTurn`), so two people talking don't lay things out over each other.
- Guests on the call see "Voice notes are on" while they are being written down. A guest who mutes isn't listened to.
- Cost: the speech model is billed per stream, so each guest adds about $0.0077 a minute while the voice note is on, counted on the owner's usage list.

## Changes made offline, during a call

The owner can change a table on a device without a connection while a call goes on at it from another device (where the owner's page hosts the room). When that device is back, it saves its changes merged with the table (`docs/tables/offline.md`), and also sends them into the room (`PATCH` on `/parties/table-sync/<table>`, owner only): the records changed or removed there since the copy it started from (`canvasChanges`), applied with `TLSocketRoom.updateStore`. Everyone on the call sees them, and the hosting page saves them with everything else, rather than saving over them. With no call on, the room answers 404 and nothing more happens.

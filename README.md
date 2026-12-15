# sandtable.place

A place to gather, model, think, play, and study.

Sandtable is a shared canvas for the things people have saved. Anyone with an invite signs in with an
emailed link (and, optionally, a passkey), links their own Are.na, Bluesky, Mastodon, public Raindrop
collections, websites and, if they choose, Readwise and Reader, and then searches all of it from any
table. Tables are drawn with tldraw, changed by several people at once, with live cursors, a video
call and voice notes.

What each person links is copied into a private store of their own, readable only by them. Only
public data is read, except Readwise, which is an opt-in exception with the person's own token.
`/about/data/` explains this to people in plain words, and `/account/` is where they link, narrow,
download and delete it.

## How it fits together

- **SvelteKit 2 and Svelte 5**, built with Bun, served by one Cloudflare Worker (`worker.mjs`), which
  also answers the WebSockets SvelteKit can't and runs the scheduled pass every five minutes.
- **D1 (`DB`)**: people, sessions, emailed links, passkeys, invites, settings, the tables list, and who
  is indexing. The schema is in `migrations/`.
- **R2 (`STATE`, and the same bucket as `SCREENSHOTS`)**: table canvases and history (`tables/`), each
  person's raw source records and kept pictures (`people/<id>/`), screenshots and drawn PDF pages,
  and the shared cache of public work (`commons/`).
- **Durable Objects**: `CursorRoom` (cursors and calls, one per page), `TableRoom` (tldraw sync, one
  per table) and `SourceStore` (one per person, holding their links, index and vectors in SQLite).
- **Workers AI**: EmbeddingGemma for likeness, Moondream for reading pictures, Deepgram for voice, and
  Llama 3.3 70B for tidying voice notes and naming tables.
- **Email Service (`EMAIL`)**: the sign-in links.

### The shared cache

The same public page or picture is processed once however many people save it. Entries under
`commons/` are keyed by a hash of the content (and model), and hold nothing about who saved it.
Readwise and anything else that isn't public never feeds it, and estimates are worked out as if it
were empty, so they never reveal what others saved. See `src/lib/server/commons.ts`.

## Deploying

To run your own copy on your Cloudflare account, see [docs/self-host.md](docs/self-host.md), or:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/caseyg/sandtable.place)

What follows is sandtable.place's own setup. Its Workers Builds deploy runs `bunx wrangler deploy` with `wrangler.jsonc`; by hand, `bun run deploy:sandtable` (`bun run deploy` is the self-host deploy the button runs).

You need a Cloudflare account with `sandtable.place` on it.

1. The D1 database `sandtable` (its id is in `wrangler.jsonc`) and the R2 bucket `sandtable` are made,
   and the first migration is applied. Later migrations go out with `bun run db:migrate`.

2. Turn on email sending for the domain, so sign-in links can be sent from `hello@sandtable.place`:

   ```sh
   bunx wrangler email sending enable sandtable.place
   ```

3. Set the address allowed to make the first account. That account is the admin, who makes invites
   at `/admin/`:

   ```sh
   bunx wrangler secret put ADMIN_EMAIL
   ```

4. Sign-in apps for sources. People link Are.na, Bluesky, Mastodon and Raindrop by signing in to
   them, so they can only bring in their own accounts. Bluesky and Mastodon need nothing set up.
   Are.na and Raindrop each need an app, registered with the callback address shown:
   - Are.na, at https://www.are.na/oauth/applications, callback
     `https://sandtable.place/api/sources/connect/arena/callback`: secrets `ARENA_CLIENT_ID` and
     `ARENA_CLIENT_SECRET`.
   - Raindrop, at https://app.raindrop.io/settings/integrations, callback
     `https://sandtable.place/api/sources/connect/raindrop/callback`: secrets `RAINDROP_CLIENT_ID` and
     `RAINDROP_CLIENT_SECRET`.

   Until an app is set up, the account page says linking that source isn't set up yet.

5. Optional secrets:
   - `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`: a Cloudflare Realtime TURN key, so calls work between
     networks that block direct connections.
   - `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`: Browser Rendering, for screenshots of pages.
   - Every AI feature is off for each person until they turn it on in their account
     (`src/lib/ai-features.ts`). Voice notes are tidied and untitled tables named by Workers AI
     (Llama 3.3 70B) with no key. `INFERENCE_COOP_API_KEY` lets people choose cooperative AI, which
     does those two jobs with inference.coop's GLM Flash instead. `VOICE_TEXT_MODEL` (such as
     `anthropic:claude-haiku-5-5`) with that provider's key replaces the corporate default.

6. Give the Worker a tldraw licence key for `sandtable.place` as `PUBLIC_TLDRAW_LICENSE_KEY`, either
   as a secret (`bunx wrangler secret put PUBLIC_TLDRAW_LICENSE_KEY`), read when a table's page is
   served, or as a Workers Builds build variable, baked into the build. Without it the canvas hides
   itself after five seconds everywhere but localhost.

7. Deploy, or connect the repository to Workers Builds with `bun run build` as the build command
   and `bunx wrangler deploy` as the deploy command:

   ```sh
   bun install
   bun run build
   bunx wrangler deploy
   ```

## Developing

```sh
bun install
bun run db:migrate:local
bun run dev
```

Without the `EMAIL` binding, sign-in links for localhost are written to the log (never elsewhere). `bun run test` runs the tests,
and `bun run check` the type check.

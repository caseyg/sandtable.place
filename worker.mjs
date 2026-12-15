// Source entrypoint: SvelteKit's fetch handler, the WebSockets it can't answer, and the scheduled pass.
import application from './.svelte-kit/cloudflare/_worker.js';
import { cursorRequest } from './src/lib/server/cursors/route.ts';
import { tableSyncRequest } from './src/lib/server/tables/sync-route.ts';
import { SYNC_PREFIX } from './src/lib/table-sync.ts';
import { viewerOf } from './src/lib/server/accounts/session.ts';
import { ownsTableId } from './src/lib/server/tables-api.ts';
import { nameIdleTables } from './src/lib/server/table-names.ts';
import { indexingPeople } from './src/lib/server/sources/indexing.ts';
import { voiceListen } from './src/lib/server/voice.ts';
import { VOICE_LISTEN_PATH } from './src/lib/voice-notes.ts';
import { aiAllowed } from './src/lib/server/ai-settings.ts';

export { CursorRoom } from './src/lib/server/cursors/room.ts';
export { TableRoom } from './src/lib/server/tables/sync-room.ts';
export { SourceStore } from './src/lib/server/sources/store.ts';

/** People whose copies are woken in one pass; the rest wait for the next. */
const PER_PASS = 50;

export default {
  fetch(request, env, context) {
    const { pathname, hostname } = new URL(request.url);
    // pile.sandtable.place is Sandpile, and its front page is Sandpile's own. Sandtable's front page is a
    // prerendered file that would be served first, so this host's "/" is answered by /pile instead
    // (wrangler.jsonc sends "/" here first; `reroute` in src/hooks.ts does the same in the browser).
    if (hostname.startsWith('pile.') && pathname === '/') {
      const url = new URL(request.url);
      url.pathname = '/pile';
      return application.fetch(new Request(url, request), env, context);
    }
    // A table changed by several people at once (tldraw sync): one Durable Object per table, while its owner is on a call there.
    if (pathname.startsWith(SYNC_PREFIX)) return tableSyncRequest(request, env, (table) => ownsTableId(request, env, table));
    // Live cursors and cursor chat: one Durable Object per page, at /parties/cursors/<page>.
    // A table's call is a second kind of connection to the same room, for the table's owner and invited guests only.
    if (pathname.startsWith('/parties/')) return cursorRequest(request, env, (table) => ownsTableId(request, env, table));
    // Voice notes on tables: a signed-in person's microphone, as a WebSocket straight to the speech model,
    // only while they and everyone on the table (`?table=`) have voice notes on.
    if (pathname === VOICE_LISTEN_PATH) return voiceListen(request, env, async () => {
      const viewer = await viewerOf(request, env);
      const table = new URL(request.url).searchParams.get('table');
      return !!viewer && !!table && (await aiAllowed(env.DB, viewer.id, 'voice', table));
    });
    // Apps send files to /v1 as multipart forms, often with no Origin (servers, scripts). SvelteKit
    // turns such forms away as cross-site; these carry a bearer token and no cookie counts for them
    // (`pile/auth.ts`), so they are let through as the same site.
    if (pathname.startsWith('/v1/') && request.method === 'POST' && !request.headers.get('origin') && /^Bearer\s/i.test(request.headers.get('authorization') ?? '')) {
      const headers = new Headers(request.headers);
      headers.set('origin', new URL(request.url).origin);
      return application.fetch(new Request(request, { headers }), env, context);
    }
    return application.fetch(request, env, context);
  },
  async scheduled(event, env, _context) {
    let failed = false;
    // Name untitled tables that were changed lately and have since been left alone.
    try {
      const result = await nameIdleTables(env, event.scheduledTime);
      if (!result.skipped) console.log(JSON.stringify({ event: 'table_names', ...result }));
    } catch {
      console.error(JSON.stringify({ event: 'table_names_failed' }));
      failed = true;
    }
    // Keep each person's copy of their sources up to date, for those who pressed Start. Each copy
    // decides what is due, logs its own counts (never what it copied), and wakes itself to carry on a long first sync.
    if (env.SOURCES && env.SOURCES_SYNC === 'true') {
      const people = await indexingPeople(env.DB).catch(() => []);
      // A different slice each pass when there are more people than one pass wakes.
      const turn = Math.floor(event.scheduledTime / 300_000);
      const start = people.length > PER_PASS ? (turn * PER_PASS) % people.length : 0;
      const due = [...people.slice(start), ...people.slice(0, start)].slice(0, PER_PASS);
      const results = await Promise.allSettled(due.map((person) => env.SOURCES.get(env.SOURCES.idFromName(`person:${person}`)).tick()));
      const stuck = results.filter((result) => result.status === 'rejected').length;
      if (stuck) {
        console.error(JSON.stringify({ event: 'source_sync_failed', people: stuck }));
        failed = true;
      }
    }
    if (failed) throw new Error('Scheduled work failed');
  }
};

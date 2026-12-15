import source from '../../../cli/pile.mjs?raw';

/** The `pile` command line tool itself, so `curl … -o pile` installs it (cli/README.md). */
export const prerender = true;
export const GET = () => new Response(source, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' } });

/**
 * The sources a person can link. To add one, write a `SourcePlugin` in `plugins/`, list it here and
 * describe it in `SOURCES` (`src/lib/source-links.ts`), which is what people read before linking.
 */
import { arena } from './plugins/arena';
import { bluesky } from './plugins/bluesky';
import { bookmarks } from './plugins/bookmarks';
import { mastodon } from './plugins/mastodon';
import { raindrop } from './plugins/raindrop';
import { readwise } from './plugins/readwise';
import { websites } from './plugins/websites';
import type { SourcePlugin } from './types';

export const SOURCE_PLUGINS: SourcePlugin[] = [arena, bluesky, mastodon, raindrop, websites, bookmarks, readwise];

export const sourcePlugin = (id: string): SourcePlugin | undefined => SOURCE_PLUGINS.find((plugin) => plugin.id === id);
export const sourceName = (id: string): string => sourcePlugin(id)?.name ?? id;

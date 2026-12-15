// See https://svelte.dev/docs/kit/types#app.d.ts
/// <reference types="@cloudflare/workers-types" />
import type { RateLimitEnvironment } from './lib/server/rate-limit';
import type { EmailBinding } from './lib/server/accounts/email';
import type { Viewer } from './lib/server/accounts/store';

declare global {
	/** The tldraw key for branch previews; empty in production builds. See src/lib/tldraw-license.ts. */
	/** tldraw's key for sandtable.place, from the build variable PUBLIC_TLDRAW_LICENSE_KEY, if the build had one. */
	const __TLDRAW_LICENSE_KEY__: string;
	/** The commit and branch this build is of (empty when unknown). */
	const __COMMIT__: string;
	const __BRANCH__: string;
	const __TLDRAW_PREVIEW_LICENSE_KEY__: string;
	namespace App {
		interface Error {
			message: string;
			/** The page's data couldn't be fetched for want of a connection (`hooks.client.ts`). */
			offline?: boolean;
		}
		interface Locals {
			/** Who is signed in, if anyone (`hooks.server.ts`). */
			viewer: Viewer | null;
		}
		interface Platform {
			env?: RateLimitEnvironment & {
				/** People, sessions, invites, passkeys and table summaries (`migrations/`). */
				DB?: D1Database;
				/** Tables' canvases and history, kept pictures and each person's raw source records (under `people/<user>/`), and the shared cache of public work (`commons/`). */
				STATE?: R2Bucket;
				/** Sign-in emails (Cloudflare Email Service). Without it links are logged. */
				EMAIL?: EmailBinding;
				EMAIL_FROM?: string;
				/** A secret: the address allowed to make the first account, which is the admin's. */
				ADMIN_EMAIL?: string;
				/** Previews only: the live site people sign in through, e.g. `https://sandtable.place` (`server/accounts/preview-signin.ts`). */
				SIGNIN_HOME?: string;
				/** The live site only: addresses of its previews, which it will sign people in to. Defaults to `*-sandtable.caseygollan.workers.dev`. */
				PREVIEW_HOSTS?: string;
				/** Previews only: a service binding to the live Worker, for checking sign-ins with it. */
				HOME?: Pick<Fetcher, 'fetch'>;
				/** tldraw's key for sandtable.place, read when a table's page is served (`src/lib/tldraw-license.ts`). A build variable of the same name works too. */
				PUBLIC_TLDRAW_LICENSE_KEY?: string;
				/** Live cursors and, on a table's page, its call: one room per page (`src/lib/server/cursors/room.ts`). */
				CURSORS?: DurableObjectNamespace;
				/** A table changed by several people at once (`src/lib/server/tables/sync-room.ts`). */
				TABLE_SYNC?: DurableObjectNamespace;
				/** One private copy of each person's linked sources (`src/lib/server/sources/store.ts`). Read it through `sourcesFor`. */
				SOURCES?: DurableObjectNamespace;
				/** `true` where each person's copy keeps itself in sync (production). */
				SOURCES_SYNC?: string;
				/** Workers AI: embeddings, reading words in pictures, speech for voice notes. */
				AI?: Ai;
				IMAGES?: ImagesBinding;
				/** Screenshots of web pages and drawn PDF pages, shared by address (the same bucket as STATE, under `screenshots/` and `renders/`). */
				SCREENSHOTS?: R2Bucket;
				/** Browser Rendering, for screenshots. */
				CLOUDFLARE_ACCOUNT_ID?: string;
				CLOUDFLARE_API_TOKEN?: string;
				/** A Cloudflare TURN key, for calls between networks that block direct connections. Without it calls use STUN alone. */
				/** Are.na and Raindrop's OAuth apps, for linking those sources by signing in (`server/sources/connect.ts`). */
				ARENA_CLIENT_ID?: string;
				ARENA_CLIENT_SECRET?: string;
				RAINDROP_CLIENT_ID?: string;
				RAINDROP_CLIENT_SECRET?: string;
				/** A copy without its own Are.na/Raindrop apps signs people in through this one (sources/broker.ts). */
				CONNECT_BROKER?: string;
				TURN_KEY_ID?: string;
				TURN_KEY_API_TOKEN?: string;
				/** Optional: a keyed provider for tidying voice notes and naming tables, used only when VOICE_TEXT_MODEL names it. Workers AI answers otherwise. */
				ANTHROPIC_API_KEY?: string;
				INFERENCE_COOP_API_KEY?: string;
				CEREBRAS_API_KEY?: string;
				VOICE_MODEL?: string;
				VOICE_TEXT_MODEL?: string;
				ASSETS?: Pick<Fetcher, 'fetch'>;
				/** Secrets: Stripe, for buying Sandpile credits at cost (`server/pile/billing.ts`). Without both, buying is off. */
				STRIPE_SECRET_KEY?: string;
				STRIPE_WEBHOOK_SECRET?: string;
			};
		}
	}
}

export {};

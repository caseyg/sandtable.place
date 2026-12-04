/**
 * PROTOTYPE (simple table UI): stand-in suggestions for a table whose owner has nothing indexed
 * where the page is running, as on a fresh preview. They are ordered by the words they share with
 * what is selected, so the ring still changes as the selection does. Not for the live site.
 */
import type { Block } from './tables';

const tile = (hue: number, mark: string) =>
	`data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 55% 72%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 45% 42%)"/></linearGradient></defs><rect width="320" height="220" fill="url(#g)"/><path d="M0 170 Q80 ${110 + (hue % 40)} 160 160 T320 ${130 + (hue % 30)} V220 H0Z" fill="hsl(${hue} 40% 30% / 0.55)"/><path d="M0 195 Q110 ${150 + (hue % 25)} 220 190 T320 180 V220 H0Z" fill="hsl(${hue} 35% 22% / 0.6)"/><text x="18" y="44" font-family="system-ui" font-size="30">${mark}</text></svg>`)}`;

export const SIMPLE_SAMPLES: Block[] = [
	{ kind: 'quote', url: 'https://example.org/bagnold#1', title: 'The Physics of Blown Sand and Desert Dunes', meta: 'R. A. Bagnold · 1941', excerpt: 'Instead of finding chaos and disorder, the observer never fails to be amazed at a simplicity of form, an exactitude of repetition.' },
	{ kind: 'link', url: 'https://example.org/singing-sand', title: 'Why some dunes sing', meta: 'example.org', excerpt: 'Booming dunes hum at around 100 Hz when a layer of dry, well sorted sand grains avalanches down the slip face.', image: tile(32, '🎶') },
	{ kind: 'image', url: 'https://example.org/barchan', title: 'Barchan dunes from above', meta: 'Are.na', image: tile(24, '🏜️') },
	{ kind: 'quote', url: 'https://example.org/repose#1', title: 'Angle of repose', meta: 'Wiki', excerpt: 'Dry sand settles at about 34 degrees. Pour more and the slope avalanches back to the same angle.' },
	{ kind: 'link', url: 'https://example.org/sand-table', title: 'The sand table as a thinking tool', meta: 'example.org', excerpt: 'Generals, teachers and therapists have all used a tray of sand to model a situation and move the pieces around together.', image: tile(210, '🗺️') },
	{ kind: 'book', url: 'https://example.org/books/world-in-a-grain', title: 'The World in a Grain', meta: 'Vince Beiser', excerpt: 'Sand is the most used natural resource after water and air.' },
	{ kind: 'image', url: 'https://example.org/ripples', title: 'Wind ripples, close', meta: 'Raindrop', image: tile(45, '〰️') },
	{ kind: 'quote', url: 'https://example.org/blake#1', title: 'Auguries of Innocence', meta: 'William Blake', excerpt: 'To see a World in a Grain of Sand, and a Heaven in a Wild Flower.' },
	{ kind: 'link', url: 'https://example.org/mind-maps', title: 'Mind maps and how notes branch', meta: 'example.org', excerpt: 'A branch is a promise to say more. Good maps grow from the middle, one short phrase at a time.', image: tile(280, '🌿') },
	{ kind: 'link', url: 'https://example.org/talking-aloud', title: 'Thinking out loud, alone and together', meta: 'example.org', excerpt: 'Saying a half formed idea aloud to someone, or to nobody, is often what finishes it.', image: tile(160, '💬') },
	{ kind: 'image', url: 'https://example.org/hourglass', title: 'Hourglass, 1700s', meta: 'Are.na', image: tile(340, '⏳') },
	{ kind: 'quote', url: 'https://example.org/dunes-move#1', title: 'How dunes migrate', meta: 'Readwise', excerpt: 'Grains hop up the windward slope and tumble down the lee side, so the whole dune walks downwind a few metres a year.' },
	{ kind: 'link', url: 'https://example.org/collage', title: 'Collage as a way of reading', meta: 'example.org', excerpt: 'Putting two saved things side by side is already an argument about them.', image: tile(190, '✂️') },
	{ kind: 'book', url: 'https://example.org/books/dune', title: 'Dune', meta: 'Frank Herbert', excerpt: 'A beginning is the time for taking the most delicate care that the balances are correct.' },
	{ kind: 'image', url: 'https://example.org/zen-garden', title: 'Raked gravel, Ryoan-ji', meta: 'Are.na', image: tile(120, '🪨') },
	{ kind: 'quote', url: 'https://example.org/granular#1', title: 'Granular matter', meta: 'Wiki', excerpt: 'A pile of sand flows like a liquid, holds a shape like a solid, and does neither when you shake it.' },
	{ kind: 'link', url: 'https://example.org/desert-walk', title: 'Walking the Empty Quarter', meta: 'example.org', excerpt: 'Four hundred miles of dunes, and the wind rewrites the map behind you every night.', image: tile(15, '🐪') },
	{ kind: 'image', url: 'https://example.org/glass', title: 'Sand into glass', meta: 'Raindrop', image: tile(200, '🔥') }
];

const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[a-z]{4,}/g) ?? []);

/** The samples, those sharing most words with `about` first; ties keep a shuffled order so each selection deals a different ring. */
export function sampleSuggestions(about: string): Block[] {
	const want = wordsOf(about);
	let seed = [...about].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);
	const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
	return SIMPLE_SAMPLES.map((block) => {
		const has = wordsOf(`${block.title} ${block.excerpt ?? ''}`);
		let shared = 0;
		for (const word of want) if (has.has(word) || [...has].some((other) => other.startsWith(word.slice(0, 4)))) shared++;
		return { block, rank: shared + random() * 0.9 };
	})
		.sort((a, b) => b.rank - a.rank)
		.map((one) => one.block);
}

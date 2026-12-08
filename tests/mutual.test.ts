import { describe, expect, test } from 'bun:test';
import { localBackend } from '../src/lib/server/sources/access';
import { callCompany, mutualSaves } from '../src/lib/server/mutual';
import { mutualGroups, sharedWith } from '../src/lib/mutual';
import { document, memoryIndex } from './helpers/sources';

const person = (...docs: Parameters<typeof document>[0][]) => {
	const index = memoryIndex();
	index.upsert(docs.map(document));
	return localBackend(index);
};

describe('mutual saves', () => {
	test('only what both saved, from the asker’s own copy, matched however the address was written', async () => {
		const ana = person(
			{ id: 'a1', source: 'arena', kind: 'link', title: 'Ana’s calm tech', url: 'https://www.calm.tech/', private: false, created: '2026-12-01T00:00:00.000Z' },
			{ id: 'a2', source: 'arena', kind: 'link', title: 'Only Ana', url: 'https://ana.example/', private: false }
		);
		const ben = person(
			{ id: 'b1', source: 'raindrop', kind: 'link', title: 'Ben’s title for it', url: 'http://calm.tech', private: false },
			{ id: 'b2', source: 'raindrop', kind: 'link', title: 'Only Ben', url: 'https://ben.example/', private: false }
		);
		const found = await mutualSaves(ana, [{ name: 'Ben', backend: ben }]);
		expect(found.map((item) => item.block.title)).toEqual(['Ana’s calm tech']);
		expect(found[0].with).toEqual(['Ben']);
		// Nothing of Ben's own is passed back: not his title, nor anything only he saved.
		expect(JSON.stringify(found)).not.toContain('Ben’s title');
		expect(JSON.stringify(found)).not.toContain('ben.example');
	});

	test('a private save of the other person never counts; the asker’s own private one may show to them', async () => {
		const ana = person({ id: 'a1', title: 'Private to Ana', url: 'https://read.example/x', private: true });
		const benPrivate = person({ id: 'b1', title: 'Private to Ben', url: 'https://read.example/x', private: true });
		const benPublic = person({ id: 'b1', source: 'arena', kind: 'link', title: 'Public at Ben', url: 'https://read.example/x', private: false });
		expect(await mutualSaves(ana, [{ name: 'Ben', backend: benPrivate }])).toEqual([]);
		expect((await mutualSaves(ana, [{ name: 'Ben', backend: benPublic }])).map((item) => item.block.title)).toEqual(['Private to Ana']);
		// The other way round: Ben sees nothing, since Ana keeps it privately.
		expect(await mutualSaves(benPublic, [{ name: 'Ana', backend: ana }])).toEqual([]);
	});

	test('pictures set down on tables are left out', async () => {
		const ana = person({ id: 'u1', source: 'uploads', kind: 'image', url: 'https://sandtable.place/tables/assets/x.png', private: true });
		const ben = person({ id: 'u1', source: 'uploads', kind: 'image', url: 'https://sandtable.place/tables/assets/x.png', private: false });
		expect(await mutualSaves(ana, [{ name: 'Ben', backend: ben }])).toEqual([]);
	});

	test('with several people, each line says who else saved it', async () => {
		const ana = person({ id: 'a', source: 'arena', kind: 'link', url: 'https://one.example/', private: false }, { id: 'b', source: 'arena', kind: 'link', url: 'https://two.example/', private: false });
		const ben = person({ id: 'x', source: 'arena', kind: 'link', url: 'https://one.example/', private: false });
		const cy = person({ id: 'y', source: 'arena', kind: 'link', url: 'https://one.example/', private: false }, { id: 'z', source: 'arena', kind: 'link', url: 'https://two.example', private: false });
		const found = await mutualSaves(ana, [{ name: 'Ben', backend: ben }, { name: 'Cy', backend: cy }]);
		expect(Object.fromEntries(found.map((item) => [item.block.url, item.with]))).toEqual({ 'https://one.example/': ['Ben', 'Cy'], 'https://two.example/': ['Cy'] });
		expect(mutualGroups({ people: ['Ben', 'Cy'], items: found }).map((group) => group.label).sort()).toEqual(['You and Cy', 'You, Ben and Cy']);
	});

	test('someone with no copy of their saves shares nothing', async () => {
		const ana = person({ id: 'a', source: 'arena', kind: 'link', private: false });
		expect(await mutualSaves(ana, [{ name: 'Ben', backend: null }])).toEqual([]);
	});
});

describe('who is on the call', () => {
	const seated = [{ user: 'ana', name: 'Ana' }, { user: 'ben', name: 'Ben' }, { user: 'ben', name: 'Ben (phone)' }, { user: 'cy', name: 'Cy' }];

	test('everyone else, once each, and only for someone on the call', () => {
		expect(callCompany(seated, 'ana')).toEqual([{ user: 'ben', name: 'Ben' }, { user: 'cy', name: 'Cy' }]);
		expect(callCompany(seated, 'dee')).toEqual([]);
		expect(callCompany([{ user: 'ana', name: 'Ana' }, { user: 'ana', name: 'Ana again' }], 'ana')).toEqual([]);
	});

	test('names the people', () => {
		expect(sharedWith(['Ben'])).toBe('You and Ben');
		expect(sharedWith(['Ben', 'Cy'])).toBe('You, Ben and Cy');
	});
});

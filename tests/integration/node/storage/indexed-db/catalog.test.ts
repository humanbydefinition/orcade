import { makeContentRecord } from '../../../../harness/content-record';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDat } from '../../../../../src/library/dat/parser';
import { checkpointPlaytime } from '../../../../../src/storage/indexed-db/playtime';
import { commitScan } from '../../../../../src/storage/indexed-db/scan';
import {
	deleteContent,
	deleteContents,
	deleteLocation,
	findGameBySha1,
	getBlob,
	importCartridges,
	listContents,
	listGames,
	listLocationsForSource,
	listRomCopySizes,
	listSources,
	putSource,
	removeSource,
	updateContent,
} from '../../../../../src/storage/indexed-db/catalog';
import { listDatEntries, updateDatProjection } from '../../../../../src/storage/indexed-db/dat';
import type { ContentRecord, LibrarySource, LocationRecord } from '../../../../../src/library/catalog/types';
import type { ScannedLocation } from '../../../../../src/library/catalog/types';

const source: LibrarySource = {
	id: 'card',
	name: 'Card',
	kind: 'folder',
	addedAt: 1,
	lastScanAt: null,
	counts: {},
	fingerprint: null,
	fileCount: 0,
	totalSize: 0,
};

function scanned(path: string, contentId: string): ScannedLocation {
	return {
		relativePath: path,
		fileName: path,
		size: 1,
		modifiedAt: 2,
		header: { system: 'gba', title: contentId, code: null },
		sha1: contentId,
		crc32: '',
		canonicalSha1: null,
		canonicalCrc32: null,
		canonicalSize: null,
		headerBytes: 0,
		contentId,
		changed: true,
	};
}

async function getContentById(contentId: string): Promise<ContentRecord | null> {
	return (await listContents()).find((item) => item.contentId === contentId) ?? null;
}

async function listAllLocations(): Promise<LocationRecord[]> {
	return (await listGames()).flatMap((game) => game.locations);
}

async function seedCartridge(
	content: ContentRecord,
	blob: ArrayBuffer = new Uint8Array([1]).buffer,
	location: LocationRecord = {
		id: `${source.id}::${content.contentId}.gba`,
		contentId: content.contentId,
		sourceId: source.id,
		relativePath: `${content.contentId}.gba`,
		fileName: `${content.contentId}.gba`,
		size: blob.byteLength,
		modifiedAt: 1,
		missing: false,
		lastSeenAt: 1,
	}
): Promise<void> {
	await importCartridges([{ content, blob, location }]);
}

async function expectation(items: ScannedLocation[]) {
	const contents = new Set((await listContents()).map((content) => content.contentId));
	return {
		sourceExists: (await listSources()).some((item) => item.id === source.id),
		locations: await listLocationsForSource(source.id),
		knownContentIds: [
			...new Set(
				items.flatMap((item) => (item.contentId && contents.has(item.contentId) ? [item.contentId] : []))
			),
		],
	};
}

describe('library db', () => {
	beforeEach(() => {
		vi.stubGlobal('indexedDB', new IDBFactory());
	});

	it('preserves a moved game on rescan and rolls back a failed commit', async () => {
		await putSource(source);
		const original = makeContentRecord({
			contentId: 'A',
			sha1: 'A',
			system: 'gba',
			title: 'Original',
			favorite: true,
			playCount: 7,
		});
		await seedCartridge(original, new Uint8Array([1]).buffer, {
			id: 'card::1.gba',
			contentId: 'A',
			sourceId: 'card',
			relativePath: '1.gba',
			fileName: '1.gba',
			size: 1,
			modifiedAt: 1,
			missing: false,
			lastSeenAt: 1,
		});
		const args = {
			source,
			scanned: [scanned('1.gba', 'B'), scanned('2.gba', 'A')],
			expected: await expectation([scanned('1.gba', 'B'), scanned('2.gba', 'A')]),
			blobs: new Map([
				['A', new Uint8Array([1]).buffer],
				['B', new Uint8Array([2]).buffer],
			]),
			fingerprint: 'fingerprint',
			createContent: (item: ScannedLocation) =>
				makeContentRecord({
					contentId: item.contentId!,
					sha1: item.sha1!,
					system: 'gba',
					title: item.fileName,
				}),
		};
		await expect(
			commitScan({
				...args,
				createContent: () => {
					throw new Error('failed');
				},
			})
		).rejects.toThrow();
		expect((await listLocationsForSource('card'))[0].contentId).toBe('A');
		expect((await getContentById('A'))?.favorite).toBe(true);
		await commitScan(args);
		expect((await getContentById('A'))?.playCount).toBe(7);
		expect((await getContentById('A'))?.favorite).toBe(true);
		expect(
			(await listLocationsForSource('card')).map((location) => [location.relativePath, location.contentId]).sort()
		).toEqual([
			['1.gba', 'B'],
			['2.gba', 'A'],
		]);
	});

	it('prevents a stale rescan from overwriting an intervening import', async () => {
		await putSource(source);
		const location = {
			id: 'card::game.gba',
			contentId: 'A',
			sourceId: 'card',
			relativePath: 'game.gba',
			fileName: 'game.gba',
			size: 1,
			modifiedAt: 1,
			missing: false,
			lastSeenAt: 1,
		};
		await seedCartridge(
			makeContentRecord({ contentId: 'A', sha1: 'A', system: 'gba' }),
			new Uint8Array([1]).buffer,
			location
		);
		const items = [scanned('game.gba', 'C')];
		const expected = await expectation(items);
		await importCartridges([
			{
				content: makeContentRecord({ contentId: 'B', sha1: 'B', system: 'gba', favorite: true }),
				blob: new Uint8Array([2]).buffer,
				location: { ...location, contentId: 'B' },
			},
		]);
		await expect(
			commitScan({
				source,
				scanned: items,
				expected,
				fingerprint: 'new',
				blobs: new Map([['C', new Uint8Array([3]).buffer]]),
				createContent: () => makeContentRecord({ contentId: 'C', sha1: 'C', system: 'gba' }),
			})
		).rejects.toThrow();
		expect((await listLocationsForSource('card'))[0].contentId).toBe('B');
		expect((await getContentById('B'))?.favorite).toBe(true);
		expect(await getContentById('C')).toBeNull();
	});

	it('does not recreate a source removed after its preview', async () => {
		await putSource(source);
		const items = [scanned('game.gba', 'A')];
		const expected = await expectation(items);
		await removeSource(source.id);
		await expect(
			commitScan({
				source,
				scanned: items,
				expected,
				blobs: new Map(),
				fingerprint: 'new',
				createContent: () => makeContentRecord({ contentId: 'A', sha1: 'A', system: 'gba' }),
			})
		).rejects.toThrow();
		expect(await listSources()).toHaveLength(0);
		expect(await getContentById('A')).toBeNull();
	});

	it('keeps an intervening title and favorite change on rescan', async () => {
		await putSource(source);
		await seedCartridge(
			makeContentRecord({ contentId: 'A', sha1: 'A', system: 'gba' }),
			new Uint8Array([1]).buffer,
			{
				id: 'card::game.gba',
				contentId: 'A',
				sourceId: 'card',
				relativePath: 'game.gba',
				fileName: 'game.gba',
				size: 1,
				modifiedAt: 1,
				missing: false,
				lastSeenAt: 1,
			}
		);
		const items = [scanned('game.gba', 'A')];
		const expected = await expectation(items);
		await updateContent('A', (content) => {
			content.favorite = true;
			content.customTitle = 'Custom';
		});
		await commitScan({
			source,
			scanned: items,
			expected,
			fingerprint: 'new',
			blobs: new Map(),
			createContent: () => {
				throw new Error('existing content must be retained');
			},
		});
		expect((await getContentById('A'))?.favorite).toBe(true);
		expect((await getContentById('A'))?.customTitle).toBe('Custom');
	});

	it('commits DAT and metadata updates together while retaining user fields', async () => {
		await seedCartridge(
			makeContentRecord({
				contentId: 'cart',
				system: 'gba',
				title: 'Game',
				favorite: true,
				playCount: 4,
			})
		);
		const entries = parseDat(
			'<datafile><game name="Game"><rom name="game.gba" size="1" crc="1" /></game></datafile>'
		);
		const changes = [{ system: 'gba' as const, entries }];
		await expect(
			updateDatProjection(changes, () => () => {
				throw new Error('projection failed');
			})
		).rejects.toThrow();
		expect(await listDatEntries()).toHaveLength(0);
		expect((await getContentById('cart'))?.datName).toBeNull();
		await Promise.all([
			updateDatProjection(changes, () => (content) => ({
				datName: 'Canonical',
				region: content.region,
				languages: content.languages,
				revision: content.revision,
				status: content.status,
				serial: content.serial,
				groupKey: content.groupKey,
				variantLabel: content.variantLabel,
			})),
			updateContent('cart', (content) => {
				content.playCount += 1;
			}),
		]);
		const updated = await getContentById('cart');
		expect(await listDatEntries()).toHaveLength(1);
		expect(updated?.datName).toBe('Canonical');
		expect(updated?.favorite).toBe(true);
		expect(updated?.playCount).toBe(5);
	});

	it('deletes orphaned content and retains shared content on removeSource', async () => {
		await putSource(source);
		const other: LibrarySource = { ...source, id: 'other', name: 'Other' };
		await putSource(other);
		const shared = makeContentRecord({ contentId: 'shared', sha1: 'shared', system: 'gba' });
		const solo = makeContentRecord({ contentId: 'solo', sha1: 'solo', system: 'gba' });
		await importCartridges([
			{
				content: shared,
				blob: new Uint8Array([1]).buffer,
				location: {
					id: 'card::shared.gba',
					contentId: 'shared',
					sourceId: 'card',
					relativePath: 'shared.gba',
					fileName: 'shared.gba',
					size: 1,
					modifiedAt: 1,
					missing: false,
					lastSeenAt: 1,
				},
			},
			{
				content: shared,
				blob: new Uint8Array([1]).buffer,
				location: {
					id: 'other::shared.gba',
					contentId: 'shared',
					sourceId: 'other',
					relativePath: 'shared.gba',
					fileName: 'shared.gba',
					size: 1,
					modifiedAt: 1,
					missing: false,
					lastSeenAt: 1,
				},
			},
			{
				content: solo,
				blob: new Uint8Array([2]).buffer,
				location: {
					id: 'card::solo.gba',
					contentId: 'solo',
					sourceId: 'card',
					relativePath: 'solo.gba',
					fileName: 'solo.gba',
					size: 1,
					modifiedAt: 1,
					missing: false,
					lastSeenAt: 1,
				},
			},
		]);
		await expect(removeSource('card', new Set(['shared', 'solo']))).rejects.toThrow(/changed/);
		expect(await listLocationsForSource('card')).toHaveLength(2);
		expect(await getBlob('solo')).not.toBeNull();
		const removed = await removeSource('card', new Set(['solo']));
		expect(removed).toEqual({ games: 1, locations: 2 });
		expect(await getContentById('solo')).toBeNull();
		expect(await getBlob('solo')).toBeNull();
		expect((await getContentById('shared'))?.contentId).toBe('shared');
		expect([...new Uint8Array((await getBlob('shared'))!)]).toEqual([1]);
	});

	it('checks the last location in the deletion transaction and preserves old stats', async () => {
		const content = makeContentRecord({ contentId: 'shared', sha1: 'shared', system: 'gba', favorite: true });
		await seedCartridge(content);
		const [first] = await listAllLocations();
		const second = { ...first, id: 'other::shared.gba', sourceId: 'other' };
		await seedCartridge(content, new ArrayBuffer(1), second);

		const results = await Promise.all([
			deleteLocation(first.id, content.contentId),
			deleteLocation(second.id, content.contentId),
		]);
		expect(results).toEqual(['location-removed', 'last-location']);
		expect(await listAllLocations()).toEqual([second]);
		expect(await getBlob(content.contentId)).not.toBeNull();
		expect(await deleteLocation(second.id, 'different', true)).toBe('changed');
		expect(await listAllLocations()).toEqual([second]);

		expect(await deleteLocation(second.id, content.contentId, true)).toBe('game-removed');
		expect(await listAllLocations()).toEqual([]);
		expect(await getBlob(content.contentId)).toBeNull();
		expect(await deleteLocation(second.id, content.contentId, true)).toBe('missing');
		await seedCartridge({ ...content, favorite: false });
		expect((await getContentById(content.contentId))?.favorite).toBe(true);
	});

	it('counts one stored copy per game and removes only the selected games in a batch', async () => {
		const a = makeContentRecord({ contentId: 'A', sha1: 'A', size: 1024 });
		const b = makeContentRecord({ contentId: 'B', sha1: 'B', size: 2 });
		const c = makeContentRecord({ contentId: 'C', sha1: 'C', size: 3, customTitle: 'Kept name' });
		await seedCartridge(a, new ArrayBuffer(1024));
		const [first] = await listAllLocations();
		await seedCartridge(a, new ArrayBuffer(1024), { ...first, id: 'other::A.gba', sourceId: 'other' });
		await seedCartridge(b, new ArrayBuffer(2));
		await seedCartridge(c, new ArrayBuffer(3));
		expect(await listRomCopySizes()).toEqual(
			new Map([
				['A', 1024],
				['B', 2],
				['C', 3],
			])
		);
		expect(await deleteContents(['A', 'C', 'A', 'missing'])).toEqual(['A', 'C']);
		expect(await listRomCopySizes()).toEqual(new Map([['B', 2]]));
		expect((await listAllLocations()).map((location) => location.contentId)).toEqual(['B']);
		await seedCartridge({ ...c, customTitle: null });
		expect((await getContentById('C'))?.customTitle).toBe('Kept name');
	});

	it('restores user stats after removeSource and loose re-import', async () => {
		const sha = 'a'.repeat(40);
		await putSource(source);
		await seedCartridge(
			makeContentRecord({
				contentId: sha,
				sha1: sha,
				system: 'gba',
				title: 'Game',
				lastPlayedAt: 1700000000000,
				playCount: 3,
				favorite: true,
				customTitle: 'My Game',
			})
		);
		await checkpointPlaytime(sha, 'session-1', 60000);
		await removeSource(source.id);
		expect(await getContentById(sha)).toBeNull();

		const other: LibrarySource = { ...source, id: 'other', name: 'Other' };
		await putSource(other);
		const freshLocation: LocationRecord = {
			id: 'other::game.gba',
			contentId: sha,
			sourceId: 'other',
			relativePath: 'game.gba',
			fileName: 'game.gba',
			size: 2048,
			modifiedAt: 1,
			missing: false,
			lastSeenAt: 1,
		};
		await importCartridges([
			{
				content: makeContentRecord({ contentId: sha, sha1: sha, system: 'gba', title: 'Game', size: 2048 }),
				blob: new Uint8Array([1]).buffer,
				location: freshLocation,
			},
		]);
		expect(await getContentById(sha)).toMatchObject({
			lastPlayedAt: 1700000000000,
			playCount: 3,
			favorite: true,
			customTitle: 'My Game',
		});
		const games = await listGames();
		expect(games[0].playtimeMs).toBe(60000);
		expect(games[0].size).toBe(2048);

		// A second remove/re-import cycle preserves the then-current values.
		await updateContent(sha, (content) => {
			content.lastPlayedAt = 1700000001000;
			content.playCount = 4;
			content.favorite = false;
		});
		await removeSource('other');
		await putSource(source);
		await importCartridges([
			{
				content: makeContentRecord({ contentId: sha, sha1: sha, system: 'gba', title: 'Game', size: 2048 }),
				blob: new Uint8Array([1]).buffer,
				location: { ...freshLocation, id: 'card::game.gba', sourceId: source.id },
			},
		]);
		expect(await getContentById(sha)).toMatchObject({
			lastPlayedAt: 1700000001000,
			playCount: 4,
			favorite: false,
			customTitle: 'My Game',
		});
	});

	it('restores user stats after deleteContent and folder re-add via commitScan', async () => {
		const sha = 'b'.repeat(40);
		await putSource(source);
		await seedCartridge(
			makeContentRecord({
				contentId: sha,
				sha1: sha,
				system: 'gba',
				title: 'Game',
				lastPlayedAt: 1700000000000,
				playCount: 2,
				customTitle: 'Folder Game',
			})
		);
		await deleteContent(sha);
		expect(await getContentById(sha)).toBeNull();

		const item = scanned('game.gba', sha);
		await commitScan({
			source,
			scanned: [item],
			blobs: new Map([[sha, new Uint8Array([1]).buffer]]),
			fingerprint: 'fingerprint',
			expected: await expectation([item]),
			createContent: (scannedItem) =>
				makeContentRecord({
					contentId: scannedItem.contentId!,
					sha1: scannedItem.sha1!,
					system: 'gba',
					title: 'Fresh',
					size: scannedItem.size,
				}),
		});
		expect(await getContentById(sha)).toMatchObject({
			lastPlayedAt: 1700000000000,
			playCount: 2,
			favorite: false,
			customTitle: 'Folder Game',
		});
	});

	it('reports commit progress per scanned file', async () => {
		await putSource(source);
		const items = [scanned('1.gba', 'A'), scanned('2.gba', 'B'), scanned('3.gba', 'C')];
		const calls: Array<[number, number, string]> = [];
		await commitScan({
			source,
			scanned: items,
			blobs: new Map(items.map((item) => [item.contentId!, new Uint8Array([1]).buffer])),
			fingerprint: 'fingerprint',
			expected: await expectation(items),
			createContent: (item) =>
				makeContentRecord({
					contentId: item.contentId!,
					sha1: item.sha1!,
					system: 'gba',
					title: item.fileName,
					size: item.size,
				}),
			onProgress: (done, total, current) => calls.push([done, total, current]),
		});
		expect(calls).toEqual([
			[1, 3, '1.gba'],
			[2, 3, '2.gba'],
			[3, 3, '3.gba'],
		]);
	});

	it('atomically replaces a location on loose import and preserves shared content', async () => {
		await putSource(source);
		const a = makeContentRecord({ contentId: 'A', sha1: 'A', system: 'gba', favorite: true });
		const location = {
			id: 'card::game.gba',
			contentId: 'A',
			sourceId: 'card',
			relativePath: 'game.gba',
			fileName: 'game.gba',
			size: 1,
			modifiedAt: 1,
			missing: false,
			lastSeenAt: 1,
		};
		await importCartridges([
			{ content: a, blob: new Uint8Array([1]).buffer, location },
			{
				content: a,
				blob: new Uint8Array([1]).buffer,
				location: { ...location, id: 'other::game.gba', sourceId: 'other' },
			},
		]);
		const b = makeContentRecord({ contentId: 'B', sha1: 'B', system: 'gba' });
		const item = { content: b, blob: new Uint8Array([2]).buffer, location: { ...location, contentId: 'B' } };
		expect(await importCartridges([item])).toEqual(['added']);
		expect((await getContentById('A'))?.favorite).toBe(true);
		expect((await listAllLocations()).find((entry) => entry.id === location.id)?.contentId).toBe('B');
		expect(await importCartridges([item])).toEqual(['duplicate']);
		expect(await listAllLocations()).toHaveLength(2);
		const invalid = makeContentRecord({ contentId: 'C', sha1: 'C', system: 'gba' });
		await expect(
			importCartridges([
				{
					content: invalid,
					blob: new Uint8Array([3]).buffer,
					location: { ...location, id: undefined as unknown as string, contentId: 'C' },
				},
			])
		).rejects.toThrow();
		expect(await getContentById('C')).toBeNull();
	});

	it('replaces its path on loose import even when another path has the same file', async () => {
		await putSource(source);
		const a = makeContentRecord({ contentId: 'A', sha1: 'A', system: 'gba' });
		const b = makeContentRecord({ contentId: 'B', sha1: 'B', system: 'gba' });
		const location = {
			id: 'card::first/game.gba',
			contentId: 'A',
			sourceId: 'card',
			relativePath: 'first/game.gba',
			fileName: 'game.gba',
			size: 1,
			modifiedAt: 1,
			missing: false,
			lastSeenAt: 1,
		};
		await importCartridges([
			{ content: a, blob: new Uint8Array([1]).buffer, location },
			{
				content: b,
				blob: new Uint8Array([2]).buffer,
				location: { ...location, id: 'card::second/game.gba', relativePath: 'second/game.gba', contentId: 'B' },
			},
		]);
		expect(
			await importCartridges([
				{ content: b, blob: new Uint8Array([2]).buffer, location: { ...location, contentId: 'B' } },
			])
		).toEqual(['linked']);
		const locations = await listLocationsForSource('card');
		expect(locations).toHaveLength(2);
		expect(locations.find((item) => item.id === location.id)?.contentId).toBe('B');
		expect(await getContentById('A')).toBeNull();
	});

	it('commits a loose-file batch together or not at all', async () => {
		await putSource(source);
		const location = {
			id: 'card::game.gba',
			contentId: 'B',
			sourceId: 'card',
			relativePath: 'game.gba',
			fileName: 'game.gba',
			size: 1,
			modifiedAt: 1,
			missing: false,
			lastSeenAt: 1,
		};
		const good = makeContentRecord({ contentId: 'B', sha1: 'B', system: 'gba' });
		const bad = makeContentRecord({ contentId: 'C', sha1: 'C', system: 'gba' });
		await expect(
			importCartridges([
				{ content: good, blob: new Uint8Array([2]).buffer, location },
				{
					content: bad,
					blob: new Uint8Array([3]).buffer,
					location: {
						...location,
						id: undefined as unknown as string,
						contentId: 'C',
						relativePath: 'bad.gba',
					},
				},
			])
		).rejects.toThrow();
		expect(await getContentById('B')).toBeNull();
		expect(await getContentById('C')).toBeNull();
		expect(await listLocationsForSource('card')).toHaveLength(0);

		const results = await importCartridges([
			{ content: good, blob: new File([new Uint8Array([2])], 'game.gba'), location },
			{
				content: good,
				blob: new Uint8Array([2]).buffer,
				location: { ...location, id: 'card::copy.gba', relativePath: 'copy.gba', fileName: 'copy.gba' },
			},
		]);
		expect(results).toEqual(['added', 'linked']);
		expect(await listLocationsForSource('card')).toHaveLength(2);
		expect([...new Uint8Array((await getBlob('B'))!)]).toEqual([2]);
	});

	it('resolves one game with its locations in findGameBySha1', async () => {
		await putSource(source);
		const sha1 = 'a'.repeat(40);
		const content = makeContentRecord({ contentId: sha1, sha1, system: 'gba', title: 'Target Game' });
		await importCartridges([
			{
				content,
				blob: new Uint8Array([9]).buffer,
				location: {
					id: 'card::target.gba',
					contentId: sha1,
					sourceId: 'card',
					relativePath: 'target.gba',
					fileName: 'target.gba',
					size: 1,
					modifiedAt: 1,
					missing: false,
					lastSeenAt: 1,
				},
			},
		]);
		const found = await findGameBySha1(sha1.toUpperCase());
		expect(found?.contentId).toBe(sha1);
		expect(found?.title).toBe('Target Game');
		expect(found?.fileName).toBe('target.gba');
		expect(found?.locations).toHaveLength(1);
		expect(found?.missing).toBe(false);
		expect(await findGameBySha1('b'.repeat(40))).toBeNull();
		expect(await findGameBySha1('not-a-sha1')).toBeNull();
	});

	it('stores file-backed ROMs on folder scan and reads older byte buffers', async () => {
		await putSource(source);
		const file = new File([new Uint8Array([5, 6, 7])], 'game.gba');
		await commitScan({
			source,
			scanned: [scanned('game.gba', 'new')],
			expected: await expectation([scanned('game.gba', 'new')]),
			blobs: new Map([['new', file]]),
			fingerprint: 'test',
			createContent: () => makeContentRecord({ contentId: 'new', sha1: 'new', system: 'gba' }),
		});
		expect([...new Uint8Array((await getBlob('new'))!)]).toEqual([5, 6, 7]);
		await seedCartridge(
			makeContentRecord({ contentId: 'old', sha1: 'old', system: 'gba' }),
			new Uint8Array([8, 9]).buffer
		);
		expect([...new Uint8Array((await getBlob('old'))!)]).toEqual([8, 9]);
	});

	it('creates the current stores in a fresh database and reopens unchanged', async () => {
		await putSource(source);
		await seedCartridge(
			makeContentRecord({ contentId: 'A', sha1: 'A', system: 'gba', title: 'Game' }),
			new Uint8Array([1]).buffer
		);
		expect(await listGames()).toHaveLength(1);
		expect((await getContentById('A'))?.title).toBe('Game');
		expect([...new Uint8Array((await getBlob('A'))!)]).toEqual([1]);
	});

	it('keeps playtime checkpoints atomic, idempotent and persistent across library removal', async () => {
		const hash = 'a'.repeat(40);
		await Promise.all([checkpointPlaytime(hash, 'one', 1000), checkpointPlaytime(hash, 'two', 2000)]);
		await checkpointPlaytime(hash, 'one', 3000);
		await checkpointPlaytime(hash, 'one', 1000);
		await seedCartridge(makeContentRecord({ contentId: hash, sha1: hash, title: 'Game' }));
		expect((await listGames())[0].playtimeMs).toBe(5000);
		expect((await findGameBySha1(hash))?.playtimeMs).toBe(5000);
		await deleteContent(hash);
		await seedCartridge(makeContentRecord({ contentId: hash, sha1: hash, title: 'Again' }));
		expect((await listGames())[0].playtimeMs).toBe(5000);
		await expect(checkpointPlaytime('b'.repeat(40), 'one', 4000)).rejects.toThrow();
		expect((await listGames())[0].playtimeMs).toBe(5000);
	});
});

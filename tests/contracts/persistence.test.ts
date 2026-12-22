import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { buildContent } from '../../src/library/catalog/content-metadata';
import { emptyDatIndex } from '../../src/library/dat/match-index';
import {
	findGameBySha1,
	getBlob,
	importCartridges,
	listRomCopySizes,
	putSource,
} from '../../src/storage/indexed-db/catalog';
import { closeConnectionForTests, withTx } from '../../src/storage/indexed-db/connection';
import { checkpointPlaytime } from '../../src/storage/indexed-db/playtime';
import { getPref, setPref } from '../../src/storage/indexed-db/preferences';
import { STORE_CONTENTS } from '../../src/storage/indexed-db/schema';

it('reopens the first public library schema with the records written by Orcade', async () => {
	vi.stubGlobal('indexedDB', new IDBFactory());
	try {
		const sha1 = 'a'.repeat(40);
		const bytes = Uint8Array.of(1, 2, 3, 4);
		const content = buildContent(
			{
				sha1,
				crc32: 'AABBCCDD',
				size: bytes.length,
				fileName: 'Sample.gba',
				header: { system: 'gba', title: 'Sample', code: 'ABCD' },
			},
			emptyDatIndex()
		);
		await putSource({
			id: 'card',
			name: 'Card',
			kind: 'folder',
			addedAt: 1,
			lastScanAt: null,
			counts: {},
			fingerprint: null,
			fileCount: 0,
			totalSize: 0,
		});
		await importCartridges([
			{
				content,
				blob: new Blob([bytes]),
				location: {
					id: 'card::Sample.gba',
					sourceId: 'card',
					contentId: sha1,
					relativePath: 'Sample.gba',
					fileName: 'Sample.gba',
					size: bytes.length,
					modifiedAt: 0,
					missing: false,
					lastSeenAt: 1,
				},
			},
		]);
		await setPref('lastId', sha1);
		await checkpointPlaytime(sha1, 'session-a', 1500);

		const connection = await withTx(STORE_CONTENTS, 'readonly', (tx) => tx.db);
		connection.close();
		closeConnectionForTests();

		expect(await findGameBySha1(sha1)).toMatchObject({
			...content,
			fileName: 'Sample.gba',
			missing: false,
			playtimeMs: 1500,
		});
		expect(new Uint8Array((await getBlob(sha1))!)).toEqual(bytes);
		expect(await listRomCopySizes()).toEqual(new Map([[sha1, bytes.length]]));
		expect(await getPref('lastId', null)).toBe(sha1);
	} finally {
		closeConnectionForTests();
		vi.unstubAllGlobals();
	}
});

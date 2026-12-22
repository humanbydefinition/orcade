import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commitScan, type ScanExpectation } from '../../../../../src/storage/indexed-db/scan';
import { listGames, listSources, putSource } from '../../../../../src/storage/indexed-db/catalog';
import type { ContentRecord, LibrarySource, ScannedLocation } from '../../../../../src/library/catalog/types';

function contentFor(item: ScannedLocation): ContentRecord {
	const contentId = item.contentId!;
	return {
		contentId,
		sha1: contentId,
		crc32: item.crc32 ?? '',
		size: item.size,
		canonicalSha1: item.canonicalSha1,
		canonicalCrc32: item.canonicalCrc32,
		canonicalSize: item.canonicalSize,
		headerBytes: item.headerBytes,
		system: item.header?.system ?? 'gba',
		title: item.header?.title ?? contentId,
		customTitle: null,
		code: item.header?.code ?? null,
		addedAt: 1,
		favorite: false,
		playCount: 0,
		lastPlayedAt: null,
		datName: null,
		region: [],
		languages: [],
		revision: null,
		status: 'unknown',
		serial: null,
		groupKey: contentId,
		variantLabel: '',
	};
}

function scanEntry(relativePath: string, contentId: string): ScannedLocation {
	return {
		relativePath,
		fileName: relativePath.split('/').pop() ?? relativePath,
		size: 16,
		modifiedAt: 10,
		header: { system: 'gba', title: 'Game', code: null },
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

const source: LibrarySource = {
	id: 'src-a',
	name: 'Folder',
	kind: 'folder',
	addedAt: 1,
	lastScanAt: null,
	counts: {},
	fingerprint: null,
	fileCount: 0,
	totalSize: 0,
};

beforeEach(() => {
	vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('commitScan', () => {
	it('keeps prior archive entries untouched when an unreadable archive path is reported', async () => {
		await putSource(source);
		const archiveEntry = scanEntry('GBA/broken.zip/Tetris.gb', 'archive-content');
		const initial: ScanExpectation = {
			sourceExists: true,
			locations: [],
			knownContentIds: [],
		};
		await commitScan({
			source,
			scanned: [archiveEntry],
			blobs: new Map([['archive-content', new Blob([new Uint8Array(16)])]]),
			fingerprint: 'v3:one',
			expected: initial,
			createContent: contentFor,
		});
		const before = await listGames();
		const previousLocation = before[0].locations[0];

		const valid = scanEntry('GBA/Emerald.gba', 'valid-content');
		const result = await commitScan({
			source,
			scanned: [valid],
			blobs: new Map([['valid-content', new Blob([new Uint8Array(16)])]]),
			fingerprint: 'v3:two',
			expected: {
				sourceExists: true,
				locations: [previousLocation],
				knownContentIds: [],
			},
			unreadablePaths: ['GBA/broken.zip'],
			createContent: contentFor,
		});

		expect(result.missing).toBe(0);
		const games = await listGames();
		const archiveGame = games.find((game) => game.contentId === 'archive-content');
		expect(archiveGame?.locations[0]).toMatchObject({
			relativePath: archiveEntry.relativePath,
			missing: false,
		});
		expect(games.some((game) => game.contentId === 'valid-content')).toBe(true);
		expect((await listSources())[0]).toMatchObject({
			counts: { gba: 2 },
			fileCount: 2,
			totalSize: 32,
			fingerprint: null,
		});
	});

	it('still marks genuinely absent paths missing when no unreadable path covers them', async () => {
		await putSource(source);
		const initial = scanEntry('GBA/Old.gba', 'old-content');
		await commitScan({
			source,
			scanned: [initial],
			blobs: new Map([['old-content', new Blob([new Uint8Array(16)])]]),
			fingerprint: 'v3:one',
			expected: { sourceExists: true, locations: [], knownContentIds: [] },
			createContent: contentFor,
		});
		const previous = (await listGames())[0].locations[0];
		const result = await commitScan({
			source,
			scanned: [scanEntry('GBA/New.gba', 'new-content')],
			blobs: new Map([['new-content', new Blob([new Uint8Array(16)])]]),
			fingerprint: 'v3:two',
			expected: { sourceExists: true, locations: [previous], knownContentIds: [] },
			createContent: contentFor,
		});
		expect(result.missing).toBe(1);
		const oldGame = (await listGames()).find((game) => game.contentId === 'old-content');
		expect(oldGame?.locations[0].missing).toBe(true);
	});
});

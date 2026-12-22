import { describe, expect, it } from 'vitest';
import {
	fingerprintScan,
	folderRoot,
	isRomFileName,
	MAX_ROM_BYTES,
	pathInFolder,
	scanPickedFiles,
	shouldSkipDirectory,
} from '../../../../src/library/workflows/scan-files';
import { locationIdFor } from '../../../../src/library/catalog/locations';
import type { ScannedLocation } from '../../../../src/library/catalog/types';
import { sha1Hex } from '../../../../src/shared/hash';
import { planFolderScan } from '../../../../src/library/workflows/rescan-source';
import { storedZip } from '../../../harness/stored-zip';

function fakeFile(name: string, relativePath: string): File {
	return { name, webkitRelativePath: relativePath } as File;
}

function scanned(path: string, modifiedAt = 100): ScannedLocation {
	return {
		relativePath: path,
		fileName: path.split('/').pop() ?? path,
		size: 1024,
		modifiedAt,
		header: null,
		sha1: null,
		crc32: null,
		canonicalSha1: null,
		canonicalCrc32: null,
		canonicalSize: null,
		headerBytes: 0,
		contentId: null,
		changed: false,
	};
}

function gbBytes(flag = 0): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(0x8000);
	bytes.set(new TextEncoder().encode('TETRIS'), 0x134);
	bytes[0x143] = flag;
	return bytes;
}

function gbaBytes(): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(0x8000);
	bytes.set(new TextEncoder().encode('EMERALD'), 0xa0);
	bytes[0xb2] = 0x96;
	return bytes;
}

describe('folder scan source matching', () => {
	it('uses an exact match for a complete scan only and honors an explicit rescan target', async () => {
		const file = (root: string, name: string, bytes: Uint8Array<ArrayBuffer>): File => {
			const picked = new File([bytes], name);
			Object.defineProperty(picked, 'webkitRelativePath', { value: `${root}/${name}` });
			return picked;
		};
		const deps = { listLocationsForSource: async () => [], listContents: async () => [] };
		const original = await planFolderScan({
			files: [file('First', 'game.gb', gbBytes())],
			target: null,
			sources: [],
			deps,
		});
		const files = [file('Second', 'game.gb', gbBytes()), file('Second', 'broken.zip', Uint8Array.of(0))];
		const args = { sources: [original.source], deps };
		const complete = await planFolderScan({ ...args, files: files.slice(0, 1), target: null });
		expect(complete.target?.id).toBe(original.source.id);

		const partial = await planFolderScan({ ...args, files, target: null });
		expect(partial.scan.unreadablePaths).toEqual(['broken.zip']);
		expect(partial.target).toBeNull();
		expect(partial.fingerprint).toBeNull();

		const refresh = await planFolderScan({ ...args, files, target: original.source });
		expect(refresh.target?.id).toBe(original.source.id);
		expect(refresh.fingerprint).toBeNull();
	});
});

describe('library scan', () => {
	it('skips art, save and junk folders but not a system folder', () => {
		for (const name of ['saves', 'states', 'bios', 'media', 'images', 'Imgs', 'box', '.git', '__MACOSX']) {
			expect(shouldSkipDirectory(name), name).toBe(true);
		}
		for (const name of ['GBA', 'gb', 'Roms', 'Game Boy Advance']) {
			expect(shouldSkipDirectory(name), name).toBe(false);
		}
	});

	it('recognises cartridge extensions only', () => {
		expect(isRomFileName('Emerald.GBA')).toBe(true);
		expect(isRomFileName('Tetris.gb')).toBe(true);
		expect(isRomFileName('Link.gbc')).toBe(true);
		expect(isRomFileName('EarthBound.sfc')).toBe(true);
		expect(isRomFileName('EarthBound.smc')).toBe(true);
		expect(isRomFileName('Tetris.dmg')).toBe(true);
		expect(isRomFileName('Link.cgb')).toBe(true);
		expect(isRomFileName('Tetris.sgb')).toBe(true);
		expect(isRomFileName('Emerald.agb')).toBe(true);
		expect(isRomFileName('manual.pdf')).toBe(false);
		expect(isRomFileName('rom.zip')).toBe(false);
		expect(isRomFileName('dump.bin')).toBe(false);
		expect(isRomFileName('Mario.nes')).toBe(true);
	});

	it('sniffs cartridge headers under unusual file names', async () => {
		const scan = await scanPickedFiles(
			[
				new File([gbaBytes()], 'dump.bin', { lastModified: 100 }),
				new File([gbBytes()], 'game.dmg', { lastModified: 100 }),
				new File([new Uint8Array(0x8000)], 'notes.bin', { lastModified: 100 }),
			],
			[]
		);
		expect(scan.locations.map((location) => location.fileName)).toEqual(['dump.bin', 'game.dmg']);
		expect(scan.locations.map((location) => location.header?.system)).toEqual(['gba', 'gb']);
	});

	it('expands ZIP archives on picked import without double-stripping folder paths', async () => {
		const rom = gbBytes();
		const zip = storedZip([
			{ name: 'Tetris.gb', data: rom },
			{ name: 'readme.txt', data: new TextEncoder().encode('not a cartridge') },
		]);
		const zipFile = new File([zip], 'games.zip', { lastModified: 100 });
		Object.defineProperty(zipFile, 'webkitRelativePath', { value: 'ROMs/GB/games.zip' });
		const scan = await scanPickedFiles([zipFile], []);
		expect(scan.locations).toHaveLength(1);
		expect(scan.locations[0].fileName).toBe('Tetris.gb');
		expect(scan.locations[0].relativePath).toBe('GB/games.zip/Tetris.gb');
		expect(scan.locations[0].contentId).toBe(await sha1Hex(rom));
	});

	it('strips the picked root but keeps nested folders', () => {
		expect(folderRoot([fakeFile('a.gba', 'ROMs/GBA/a.gba')])).toBe('ROMs');
		expect(pathInFolder(fakeFile('a.gba', 'ROMs/GBA/a.gba'))).toBe('GBA/a.gba');
		expect(pathInFolder(fakeFile('a.gba', 'ROMs/a.gba'))).toBe('a.gba');
		expect(pathInFolder(fakeFile('a.gba', ''))).toBe('a.gba');
	});

	it('ignores stamps and follows content identity in folder fingerprints', async () => {
		const first = await fingerprintScan([scanned('GBA/a.gba'), scanned('GB/b.gb')]);
		const second = await fingerprintScan([scanned('GB/b.gb'), scanned('GBA/a.gba')]);
		const restamped = await fingerprintScan([scanned('GBA/a.gba', 200), scanned('GB/b.gb', 300)]);
		expect(first).toBe(second);
		expect(first).toBe(restamped);
		expect(first.startsWith('v3:')).toBe(true);
	});

	it('distinguishes content with identical file metadata in folder fingerprints', async () => {
		const first = { ...scanned('GBA/a.gba'), contentId: 'content-a' };
		const second = { ...first, contentId: 'content-b' };
		expect(await fingerprintScan([first])).not.toBe(await fingerprintScan([second]));
	});

	it('namespaces location ids by source', () => {
		expect(locationIdFor('src-1', 'GBA/a.gba')).toBe('src-1::GBA/a.gba');
		expect(locationIdFor('src-1', 'a.gba')).not.toBe(locationIdFor('src-2', 'a.gba'));
	});

	it('detects replaced bytes on rescanning when size and modification time match', async () => {
		const original = new Uint8Array([1, 2, 3]);
		const replacement = new Uint8Array([3, 2, 1]);
		const contentId = await sha1Hex(original);
		const file = new File([replacement], 'game.gba', { lastModified: 100 });
		const result = await scanPickedFiles(
			[file],
			[
				{
					id: 'card::game.gba',
					sourceId: 'card',
					contentId,
					relativePath: 'game.gba',
					fileName: 'game.gba',
					size: 3,
					modifiedAt: 100,
					missing: false,
					lastSeenAt: 1,
				},
			]
		);
		expect(result.locations).toHaveLength(1);
		expect(result.locations[0].changed).toBe(true);
		expect(result.locations[0].contentId).not.toBe(contentId);
		expect(result.blobs.get(result.locations[0].contentId!)).toBe(file);
	});

	it('skips art, save, and junk directories in scanPickedFiles', async () => {
		const rom = new File([gbaBytes()], 'Emerald.gba', { lastModified: 100 });
		Object.defineProperty(rom, 'webkitRelativePath', { value: 'ROMs/GBA/Emerald.gba' });
		const saved = new File([gbaBytes()], 'backup.gba', { lastModified: 100 });
		Object.defineProperty(saved, 'webkitRelativePath', { value: 'ROMs/saves/backup.gba' });
		const git = new File([gbaBytes()], 'junk.gba', { lastModified: 100 });
		Object.defineProperty(git, 'webkitRelativePath', { value: 'ROMs/.git/junk.gba' });
		const scan = await scanPickedFiles([rom, saved, git], []);
		expect(scan.locations.map((item) => item.relativePath)).toEqual(['GBA/Emerald.gba']);
	});

	it('reports unreadable ZIP archives as diagnostics and unknown paths beside valid ROMs', async () => {
		const good = new File([gbaBytes()], 'Emerald.gba', { lastModified: 100 });
		Object.defineProperty(good, 'webkitRelativePath', { value: 'ROMs/GBA/Emerald.gba' });
		const broken = new File([new Uint8Array([1, 2, 3, 4])], 'broken.zip', { lastModified: 100 });
		Object.defineProperty(broken, 'webkitRelativePath', { value: 'ROMs/GBA/broken.zip' });
		const scan = await scanPickedFiles([good, broken], []);
		expect(scan.locations.map((item) => item.relativePath)).toEqual(['GBA/Emerald.gba']);
		expect(scan.unreadablePaths).toEqual(['GBA/broken.zip']);
		expect(scan.diagnostics).toEqual([
			expect.objectContaining({
				relativePath: 'GBA/broken.zip',
				fileName: 'broken.zip',
				kind: 'unreadable-archive',
			}),
		]);
	});

	it('rejects oversized cartridges before reading them', async () => {
		let read = false;
		const file = {
			name: 'large.gba',
			size: MAX_ROM_BYTES + 1,
			lastModified: 1,
			arrayBuffer: async () => {
				read = true;
				return new ArrayBuffer(0);
			},
		} as File;
		await expect(scanPickedFiles([file], [])).rejects.toThrow();
		expect(read).toBe(false);
	});
});

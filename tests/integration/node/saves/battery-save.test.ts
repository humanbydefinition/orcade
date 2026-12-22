import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	batterySaveExtension,
	exportBatteryFileName,
	formatBatterySize,
	MAX_BATTERY_SAVE_BYTES,
	readStoredBatterySave,
	validateBatterySaveBytes,
	writeStoredBatterySave,
} from '../../../../src/saves/battery-save';
import { saveNamespace } from '../../../../src/saves/namespace';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const nesSha1 = 'd'.repeat(40);
const nesNamespace = saveNamespace('nes', nesSha1);
const nesPath = `fceumm/${nesNamespace}`;
const journalFile = '.orcade-battery-import-v1';

function installSaveLocks(): Set<string> {
	const held = new Set<string>();
	vi.stubGlobal('navigator', {
		locks: {
			async request<T>(name: string, _options: LockOptions, callback: LockGrantedCallback<T>) {
				if (held.has(name)) return callback(null);
				held.add(name);
				try {
					return await callback({ name, mode: 'exclusive' });
				} finally {
					held.delete(name);
				}
			},
		},
	});
	return held;
}

afterEach(() => vi.unstubAllGlobals());

describe('battery saves', () => {
	it('battery save extensions and file names follow system conventions', () => {
		expect(batterySaveExtension('gb')).toBe('.sav');
		expect(batterySaveExtension('gbc')).toBe('.sav');
		expect(batterySaveExtension('gba')).toBe('.sav');
		expect(batterySaveExtension('snes')).toBe('.srm');
		expect(batterySaveExtension('nes')).toBe('.srm');
		expect(exportBatteryFileName('Pokémon Emerald', 'gba')).toBe('Pokémon Emerald.sav');
		expect(exportBatteryFileName('EarthBound: USA', 'snes')).toBe('EarthBound USA.srm');
		expect(exportBatteryFileName('Super Mario Bros.: USA', 'nes')).toBe('Super Mario Bros. USA.srm');
		expect(exportBatteryFileName('   ', 'gb')).toBe('game.sav');
	});

	it('formatBatterySize prints readable byte and kilobyte labels', () => {
		expect(formatBatterySize(0)).toBe('');
		expect(formatBatterySize(512)).toBe('512 B');
		expect(formatBatterySize(32 * 1024)).toBe('32 KB');
		expect(formatBatterySize(128 * 1024)).toBe('128 KB');
		expect(formatBatterySize(1536)).toBe('1.5 KB');
	});

	it('validateBatterySaveBytes accepts raw SRAM and rejects empty, huge, or save-state files', () => {
		const sram = new Uint8Array(32 * 1024);
		sram[0] = 0x42;
		const valid = validateBatterySaveBytes(sram);
		expect(valid).toHaveLength(32 * 1024);
		expect(valid[0]).toBe(0x42);

		expect(() => validateBatterySaveBytes(new Uint8Array(0))).toThrow(/empty/);
		expect(() => validateBatterySaveBytes(new Uint8Array(MAX_BATTERY_SAVE_BYTES + 1))).toThrow(/too large/);

		// Reject state files and RZIP files passed directly to the raw storage path.
		expect(() => validateBatterySaveBytes(new TextEncoder().encode('RASTATE\x01rest'))).toThrow(/save state/);
		expect(() => validateBatterySaveBytes(new TextEncoder().encode('#RZIPv\x01#'))).toThrow(/decompressed/);
		expect(() =>
			validateBatterySaveBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
		).toThrow(/save state/);
		expect(() => validateBatterySaveBytes(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]))).toThrow(/save state/);
		expect(() => validateBatterySaveBytes(new TextEncoder().encode('#!s9xsnp:0012\n'))).toThrow(/save state/);
	});

	it('OPFS helpers read, write, and clear stale auto-save slot 9 files', async () => {
		const opfs = createFakeOpfs();
		const sha1 = 'a'.repeat(40);
		expect(await readStoredBatterySave(opfs.storage, 'gba', sha1)).toBeNull();

		// Seed a stale auto-save in the same namespace before importing SRAM.
		const nsPath = `mgba/${saveNamespace('gba', sha1)}`;
		opfs.seedDir(nsPath, {
			'slot_9.state': { bytes: new Uint8Array([1, 2, 3]), lastModified: 100 },
			'slot_9.png': { bytes: new Uint8Array([4, 5]), lastModified: 100 },
			'slot_9.lock': { bytes: new Uint8Array([1]), lastModified: 100 },
			'slot_0.state': { bytes: new Uint8Array([9, 9]), lastModified: 100 },
		});

		const payload = new Uint8Array([10, 20, 30, 40]);
		await writeStoredBatterySave(opfs.storage, 'gba', sha1, payload);

		const read = await readStoredBatterySave(opfs.storage, 'gba', sha1);
		expect(read?.bytes).toEqual(payload);
		const nsFiles = opfs.dirs.get(nsPath)!.files;
		expect(nsFiles.has('slot_9.state')).toBe(false);
		expect(nsFiles.has('slot_9.png')).toBe(false);
		expect(nsFiles.has('slot_9.lock')).toBe(false);
		// Manual save slots remain untouched.
		expect(nsFiles.has('slot_0.state')).toBe(true);
	});

	it('writes NES battery saves under the fceumm engine directory', async () => {
		installSaveLocks();
		const opfs = createFakeOpfs();
		const { files } = opfs.seedDir(nesPath, {
			'slot_9.state': { bytes: new Uint8Array([1]), lastModified: 100 },
			'slot_9.png': { bytes: new Uint8Array([2]), lastModified: 100 },
		});
		const payload = new Uint8Array([7, 7, 7]);
		await writeStoredBatterySave(opfs.storage, 'nes', nesSha1, payload);
		expect((await readStoredBatterySave(opfs.storage, 'nes', nesSha1))?.bytes).toEqual(payload);
		expect(files.has('slot_9.state')).toBe(false);
		expect(files.has('slot_9.png')).toBe(false);
		expect(files.has(journalFile)).toBe(false);
	});

	it('rejects NES library import and export while another view holds the save lock', async () => {
		const held = installSaveLocks();
		const opfs = createFakeOpfs();
		const original = Uint8Array.of(1, 2);
		const { files } = opfs.seedDir(nesPath, { 'sram.bin': original, 'slot_9.state': Uint8Array.of(3) });
		held.add(`orcade.save.${nesNamespace}`);

		await expect(writeStoredBatterySave(opfs.storage, 'nes', nesSha1, Uint8Array.of(4))).rejects.toThrow(
			'still in use'
		);
		await expect(readStoredBatterySave(opfs.storage, 'nes', nesSha1)).rejects.toThrow('still in use');

		expect(files.get('sram.bin')?.bytes).toEqual(original);
		expect(files.has('slot_9.state')).toBe(true);
		expect(files.has(journalFile)).toBe(false);
	});

	it.each([Uint8Array.of(1, 2), undefined])(
		'recovers interrupted NES SRAM before library export (%j)',
		async (prior) => {
			installSaveLocks();
			const opfs = createFakeOpfs();
			const auto = Uint8Array.of(6);
			const { files } = opfs.seedDir(nesPath, {
				[journalFile]: prior ? Uint8Array.of(2, ...prior) : Uint8Array.of(1),
				'sram.bin': Uint8Array.of(9),
				'slot_9.state': auto,
			});

			expect((await readStoredBatterySave(opfs.storage, 'nes', nesSha1))?.bytes).toEqual(prior);
			expect(files.get('sram.bin')?.bytes).toEqual(prior);
			expect(files.get('slot_9.state')?.bytes).toEqual(auto);
			expect(files.has(journalFile)).toBe(false);
		}
	);

	it('recovers a committed offline replacement when the stale auto-save could not be removed', async () => {
		const held = installSaveLocks();
		const opfs = createFakeOpfs();
		const payload = Uint8Array.of(7, 8);
		const manual = Uint8Array.of(5);
		const { files, handle } = opfs.seedDir(nesPath, {
			'sram.bin': Uint8Array.of(1),
			'slot_9.state': Uint8Array.of(2),
			'slot_9.png': Uint8Array.of(3),
			'slot_0.state': manual,
		});
		const remove = handle.removeEntry.bind(handle);
		const denied = vi
			.spyOn(handle, 'removeEntry')
			.mockImplementation((name) =>
				name === 'slot_9.state' ? Promise.reject(new Error('State removal denied.')) : remove(name)
			);

		await expect(writeStoredBatterySave(opfs.storage, 'nes', nesSha1, payload)).rejects.toThrow(
			'Battery save imported. Open the game to finish save recovery.'
		);
		expect(held.size).toBe(0);
		expect(files.get('sram.bin')?.bytes).toEqual(payload);
		expect(files.has(journalFile)).toBe(true);
		denied.mockRestore();

		expect((await readStoredBatterySave(opfs.storage, 'nes', nesSha1))?.bytes).toEqual(payload);
		expect(files.has('slot_9.state')).toBe(false);
		expect(files.has('slot_9.png')).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manual);
		expect(files.has(journalFile)).toBe(false);
	});

	it('preserves DS saves when called without cartridge validation', async () => {
		const opfs = createFakeOpfs();
		const sha1 = 'b'.repeat(40);
		const nsPath = `melonds/${saveNamespace('nds', sha1)}`;
		const original = new Uint8Array([1, 2, 3, 4]);
		const state = new Uint8Array([5, 6]);
		opfs.seedDir(nsPath, {
			'sram.bin': { bytes: original, lastModified: 100 },
			'slot_9.state': { bytes: state, lastModified: 100 },
			'slot_9.png': { bytes: state, lastModified: 100 },
			'slot_9.lock': { bytes: state, lastModified: 100 },
		});

		for (const payload of [new Uint8Array(2), new Uint8Array(4)]) {
			await expect(writeStoredBatterySave(opfs.storage, 'nds', sha1, payload)).rejects.toThrow(/require the ROM/);
			expect(opfs.dirs.get(nsPath)?.files.get('sram.bin')?.bytes).toEqual(original);
			for (const name of ['slot_9.state', 'slot_9.png', 'slot_9.lock']) {
				expect(opfs.dirs.get(nsPath)?.files.get(name)?.bytes).toEqual(state);
			}
		}
		await expect(writeStoredBatterySave(opfs.storage, 'nds', 'c'.repeat(40), new Uint8Array(4))).rejects.toThrow(
			/require the ROM/
		);
		expect(opfs.dirs.has(`melonds/${saveNamespace('nds', 'c'.repeat(40))}`)).toBe(false);
	});
});

import { describe, expect, it } from 'vitest';
import {
	openSaveNamespaceDir,
	probeDirectoryWritable,
	writableSaveDirectory,
	writeOpfsFile,
} from '../../../../src/saves/opfs';
import { prepareRomSaveLocation } from '../../../../src/saves/namespace';
import { createFakeOpfs } from '../../../harness/fake-opfs';

describe('OPFS save storage helpers', () => {
	it('writeOpfsFile writes bytes and aborts the writable stream on failure', async () => {
		const ok = createFakeOpfs();
		await writeOpfsFile(ok.root.handle, 'sram.bin', new Uint8Array([1, 2, 3]));
		expect(ok.root.files.get('sram.bin')?.bytes).toEqual(new Uint8Array([1, 2, 3]));
		expect(ok.aborted).toBe(0);

		const denied = createFakeOpfs({ denyWrite: true });
		await expect(writeOpfsFile(denied.root.handle, 'sram.bin', new Uint8Array([1]))).rejects.toThrow(/denied/);
		expect(denied.aborted).toBe(1);
	});

	it('openSaveNamespaceDir navigates by system engine directory and respects create', async () => {
		const tree = createFakeOpfs();
		expect(await openSaveNamespaceDir(undefined, 'gba', 'gba.ns', true)).toBeNull();
		expect(await openSaveNamespaceDir(tree.storage, 'gba', 'gba.ns', false)).toBeNull();

		const gbaDir = await openSaveNamespaceDir(tree.storage, 'gba', 'gba.ns', true);
		const snesDir = await openSaveNamespaceDir(tree.storage, 'snes', 'snes.ns', true);
		expect(gbaDir).toBeTruthy();
		expect(snesDir).toBeTruthy();
		expect(tree.root.children.has('mgba')).toBe(true);
		expect(tree.root.children.has('snes9x')).toBe(true);
	});

	it('writableSaveDirectory and prepareRomSaveLocation probe OPFS once on the target directory', async () => {
		const tree = createFakeOpfs();
		const sha1 = 'a'.repeat(40);
		const prepared = await prepareRomSaveLocation({ sha1, system: 'snes', storage: tree.storage });
		expect(prepared).toEqual({ persist: true, namespace: `snes.${sha1}` });
		expect(tree.probes).toEqual([`snes9x/snes.${sha1}`]);
		expect(tree.root.files.size).toBe(0);
		const targetDir = tree.root.children.get('snes9x')?.children.get(`snes.${sha1}`);
		expect(targetDir?.files.size).toBe(0);

		expect(await writableSaveDirectory(tree.storage, 'gba', 'local.gba.test')).toBe(true);
		expect(await probeDirectoryWritable(tree.root.handle)).toBe(true);
	});

	it('reports inaccessible and unwritable storage without leaving a probe', async () => {
		expect(await writableSaveDirectory(undefined, 'gba', 'local.gba.test')).toBe(false);
		expect(
			await writableSaveDirectory(
				{
					getDirectory: async () => {
						throw new Error('denied');
					},
				},
				'gba',
				'local.gba.test'
			)
		).toBe(false);
		const unwritable = createFakeOpfs({ denyWrite: true });
		expect(await writableSaveDirectory(unwritable.storage, 'gba', 'local.gba.test')).toBe(false);
		const targetDir = unwritable.root.children.get('mgba')?.children.get('local.gba.test');
		expect(targetDir?.files.size).toBe(0);

		const denied = createFakeOpfs({ denyDirectory: true });
		expect(await writableSaveDirectory(denied.storage, 'snes', 'local.snes.test')).toBe(false);
	});
});

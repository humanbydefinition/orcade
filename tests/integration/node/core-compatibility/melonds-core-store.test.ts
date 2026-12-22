import { afterEach, describe, expect, it, vi } from 'vitest';
import { MELONDS_CORE_RELEASE } from '../../../../src/emulators/melonds/core-release';
import {
	getMelonDsCoreStatus,
	importMelonDsCore,
	readMelonDsCore,
	removeMelonDsCore,
} from '../../../../src/emulators/melonds/core-store';
import { coreFixtureBytes } from '../../../harness/core-fixtures';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const { byteLength, fileName, sha256 } = MELONDS_CORE_RELEASE;
const approvedDigest = Uint8Array.from(sha256.match(/../g)!, (byte) => Number.parseInt(byte, 16)).buffer;
const melondsFixture = coreFixtureBytes('melonds');

afterEach(() => vi.restoreAllMocks());

describe('local melonDS core storage', () => {
	it('guides missing and invalid installations to Settings', async () => {
		const { root, storage } = createFakeOpfs();
		expect(await getMelonDsCoreStatus(storage)).toBe('missing');
		await expect(readMelonDsCore(storage)).rejects.toThrow(/Settings → Emulator cores/);
		await removeMelonDsCore(storage);
		expect(root.children.size).toBe(0);

		const invalid = createFakeOpfs();
		invalid.seedDir('emulator-cores', { [fileName]: new Uint8Array(8) });
		expect(await getMelonDsCoreStatus(invalid.storage)).toBe('invalid');
		await expect(readMelonDsCore(invalid.storage)).rejects.toThrow(/installed melonDS core is incompatible/);
	});

	it('rejects wrong sizes, wrong digests, and another core without opening writable storage', async () => {
		const { root, storage } = createFakeOpfs();
		const wrongSize = new Blob([new Uint8Array(8)]);
		const read = vi.spyOn(wrongSize, 'arrayBuffer');
		await expect(importMelonDsCore(wrongSize, storage)).rejects.toThrow(/53c7c6cb/);
		expect(read).not.toHaveBeenCalled();
		await expect(importMelonDsCore(new Blob([new Uint8Array(byteLength)]), storage)).rejects.toThrow(/53c7c6cb/);
		await expect(importMelonDsCore(new File([new Uint8Array(8)], 'melonds.wasm'), storage)).rejects.toThrow(
			/53c7c6cb/
		);
		expect(root.children.size).toBe(0);
	});

	it('imports, verifies, reads, and removes the core without removing saves or other cores', async () => {
		const { root, storage, seedDir } = createFakeOpfs();
		const save = Uint8Array.of(1, 2, 3);
		const saves = seedDir('melonds/nds.example', { 'sram.bin': save });
		const other = seedDir('emulator-cores', { 'mgba.wasm': Uint8Array.of(9) });
		const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		const bytes = new Uint8Array(byteLength).fill(0xa6);
		await importMelonDsCore(new Blob([bytes]), storage);
		expect(root.children.get('emulator-cores')?.files.get(fileName)?.bytes).toEqual(bytes);
		expect(await getMelonDsCoreStatus(storage)).toBe('installed');
		expect(new Uint8Array(await readMelonDsCore(storage))).toEqual(bytes);
		expect(digest.mock.calls.length).toBeGreaterThanOrEqual(3);
		digest.mockRestore();

		expect(await getMelonDsCoreStatus(storage)).toBe('invalid');
		await expect(readMelonDsCore(storage)).rejects.toThrow(/incompatible/);
		await removeMelonDsCore(storage);
		await removeMelonDsCore(storage);
		expect(await getMelonDsCoreStatus(storage)).toBe('missing');
		expect(saves.files.get('sram.bin')?.bytes).toEqual(save);
		expect(other.files.get('mgba.wasm')?.bytes).toEqual(Uint8Array.of(9));
	});

	it('keeps the previous file when a replacement write fails', async () => {
		const tree = createFakeOpfs({ denyWrite: true });
		const before = new Uint8Array(byteLength).fill(0x25);
		const directory = tree.seedDir('emulator-cores', { [fileName]: before });
		const file = new Blob([new Uint8Array(byteLength).fill(0x38)]);
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		await expect(importMelonDsCore(file, tree.storage)).rejects.toThrow(/denied/);
		expect(directory.files.get(fileName)?.bytes).toEqual(before);
		expect(tree.aborted).toBe(1);
	});

	it.skipIf(!melondsFixture)('accepts the real pinned fixture and hashes it at the import boundary', async () => {
		const tree = createFakeOpfs();
		await importMelonDsCore(new Blob([Uint8Array.from(melondsFixture!)]), tree.storage);
		expect(await getMelonDsCoreStatus(tree.storage)).toBe('installed');
		expect(new Uint8Array(await readMelonDsCore(tree.storage))).toEqual(melondsFixture);
	});
});

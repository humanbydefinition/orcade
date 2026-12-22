import { afterEach, describe, expect, it, vi } from 'vitest';
import { MGBA_CORE_RELEASE } from '../../../../src/emulators/mgba/core-release';
import {
	getMgbaCoreStatus,
	importMgbaCore,
	readMgbaCore,
	removeMgbaCore,
} from '../../../../src/emulators/mgba/core-store';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const { byteLength, fileName, sha256 } = MGBA_CORE_RELEASE;
const approvedDigest = Uint8Array.from(sha256.match(/../g)!, (byte) => Number.parseInt(byte, 16)).buffer;

afterEach(() => vi.restoreAllMocks());

describe('local mGBA core storage', () => {
	it('guides the user to install a missing core without creating storage', async () => {
		const { root, storage } = createFakeOpfs();
		expect(await getMgbaCoreStatus(storage)).toBe('missing');
		await expect(readMgbaCore(storage)).rejects.toThrow(/Settings → Emulator cores/);
		await removeMgbaCore(storage);
		expect(root.children.size).toBe(0);
	});

	it('rejects incorrect hashes and file sizes before writing', async () => {
		const { root, storage } = createFakeOpfs();
		const wrongSize = new Blob([new Uint8Array(8)]);
		const read = vi.spyOn(wrongSize, 'arrayBuffer');
		await expect(importMgbaCore(wrongSize, storage)).rejects.toThrow(/0\.3\.1/);
		expect(read).not.toHaveBeenCalled();
		await expect(importMgbaCore(new Blob([new Uint8Array(byteLength)]), storage)).rejects.toThrow(/0\.3\.1/);
		expect(root.children.size).toBe(0);
	});

	it('loads verified bytes across callers and removes the core without removing saves', async () => {
		const { root, storage, seedDir } = createFakeOpfs();
		const save = Uint8Array.of(1, 2, 3);
		const saves = seedDir('mgba/gba.example', { 'sram.bin': save });
		const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		const bytes = new Uint8Array(byteLength).fill(0xa6);
		await importMgbaCore(new Blob([bytes]), storage);
		expect(root.children.get('emulator-cores')?.files.get(fileName)?.bytes).toEqual(bytes);
		expect(await getMgbaCoreStatus(storage)).toBe('installed');
		expect(new Uint8Array(await readMgbaCore(storage))).toEqual(bytes);
		expect(digest.mock.calls.map(([algorithm]) => algorithm)).toEqual(['SHA-256', 'SHA-256', 'SHA-256']);
		digest.mockRestore();

		expect(await getMgbaCoreStatus(storage)).toBe('invalid');
		await expect(readMgbaCore(storage)).rejects.toThrow(/installed mGBA core is incompatible/);
		await removeMgbaCore(storage);
		await removeMgbaCore(storage);
		expect(await getMgbaCoreStatus(storage)).toBe('missing');
		expect(saves.files.get('sram.bin')?.bytes).toEqual(save);
	});

	it('keeps the previous file when a replacement is rejected or fails to write', async () => {
		const tree = createFakeOpfs({ denyWrite: true });
		const before = new Uint8Array(byteLength).fill(0x25);
		const directory = tree.seedDir('emulator-cores', { [fileName]: before });
		const file = new Blob([new Uint8Array(byteLength).fill(0x38)]);
		await expect(importMgbaCore(file, tree.storage)).rejects.toThrow(/0\.3\.1/);
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		await expect(importMgbaCore(file, tree.storage)).rejects.toThrow(/denied/);
		expect(directory.files.get(fileName)?.bytes).toEqual(before);
		expect(tree.aborted).toBe(1);
	});
});

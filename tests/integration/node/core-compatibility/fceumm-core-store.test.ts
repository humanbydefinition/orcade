import { afterEach, describe, expect, it, vi } from 'vitest';
import { FCEUMM_CORE_RELEASE } from '../../../../src/emulators/fceumm/core-release';
import {
	getFceummCoreStatus,
	importFceummCore,
	readFceummCore,
	removeFceummCore,
} from '../../../../src/emulators/fceumm/core-store';
import { coreFixtureBytes } from '../../../harness/core-fixtures';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const { byteLength, fileName, sha256 } = FCEUMM_CORE_RELEASE;
const approvedDigest = Uint8Array.from(sha256.match(/../g)!, (byte) => Number.parseInt(byte, 16)).buffer;
const fceummFixture = coreFixtureBytes('fceumm');

function syntheticWasm(): Uint8Array {
	const bytes = new Uint8Array(byteLength);
	bytes.set([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
	return bytes;
}

afterEach(() => vi.restoreAllMocks());

describe('local FCEUmm core storage', () => {
	it('guides missing and invalid installations to Settings', async () => {
		const { root, storage } = createFakeOpfs();
		expect(await getFceummCoreStatus(storage)).toBe('missing');
		await expect(readFceummCore(storage)).rejects.toThrow(/Settings → Emulator cores/);
		await removeFceummCore(storage);
		expect(root.children.size).toBe(0);

		const invalid = createFakeOpfs();
		invalid.seedDir('emulator-cores', { [fileName]: Uint8Array.of(1, 2, 3) });
		expect(await getFceummCoreStatus(invalid.storage)).toBe('invalid');
		await expect(readFceummCore(invalid.storage)).rejects.toThrow(/installed FCEUmm core is incompatible/);
	});

	it('imports a verified WASM as one installation', async () => {
		const wasm = syntheticWasm();
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		const tree = createFakeOpfs();
		await importFceummCore(new Blob([Uint8Array.from(wasm)]), tree.storage);
		expect(tree.root.children.get('emulator-cores')?.files.get(fileName)?.bytes).toEqual(wasm);
		expect(await getFceummCoreStatus(tree.storage)).toBe('installed');
		const core = await readFceummCore(tree.storage);
		expect(new Uint8Array(core)).toEqual(wasm);
		await removeFceummCore(tree.storage);
		expect(await getFceummCoreStatus(tree.storage)).toBe('missing');
	});

	it('rejects incorrect lengths and digests before writing and preserves a previous installation', async () => {
		const tree = createFakeOpfs({ denyWrite: false });
		const directory = tree.seedDir('emulator-cores');
		const wasm = syntheticWasm();
		const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		await importFceummCore(new Blob([Uint8Array.from(wasm)]), tree.storage);

		await expect(importFceummCore(new Blob([new Uint8Array(8)]), tree.storage)).rejects.toThrow(
			/Unsupported core file\. Choose the fceumm\.wasm built for Orcade/
		);
		digest.mockResolvedValueOnce(new Uint8Array(32).buffer);
		await expect(
			importFceummCore(new File([new Uint8Array(byteLength)], 'fceumm.wasm'), tree.storage)
		).rejects.toThrow(/Unsupported core file/);
		expect(await getFceummCoreStatus(tree.storage)).toBe('installed');
		expect(new Uint8Array(await readFceummCore(tree.storage))).toEqual(syntheticWasm());
		expect(directory.files.get(fileName)?.bytes).toEqual(wasm);
	});

	it('removes only fceumm.wasm and keeps saves and other cores', async () => {
		const tree = createFakeOpfs();
		const wasm = syntheticWasm();
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		const saves = tree.seedDir('fceumm/nes.example', {
			'sram.bin': Uint8Array.of(1),
			'slot_9.state': Uint8Array.of(2),
		});
		const cores = tree.seedDir('emulator-cores', {
			'mgba.wasm': Uint8Array.of(3),
			'melonds.wasm': Uint8Array.of(4),
			'snes9x.core': Uint8Array.of(5),
		});
		await importFceummCore(new Blob([Uint8Array.from(wasm)]), tree.storage);
		const core = await readFceummCore(tree.storage);
		await removeFceummCore(tree.storage);
		expect(tree.root.children.get('emulator-cores')?.files.has(fileName)).toBe(false);
		expect(cores.files.get('mgba.wasm')?.bytes).toEqual(Uint8Array.of(3));
		expect(cores.files.get('melonds.wasm')?.bytes).toEqual(Uint8Array.of(4));
		expect(cores.files.get('snes9x.core')?.bytes).toEqual(Uint8Array.of(5));
		expect(saves.files.get('sram.bin')?.bytes).toEqual(Uint8Array.of(1));
		expect(saves.files.get('slot_9.state')?.bytes).toEqual(Uint8Array.of(2));
		expect(new Uint8Array(core)).toEqual(wasm);
		await expect(readFceummCore(tree.storage)).rejects.toThrow(/Settings → Emulator cores/);
	});

	it.skipIf(!fceummFixture)('accepts the real pinned fixture with real hashing', async () => {
		const tree = createFakeOpfs();
		await importFceummCore(new Blob([Uint8Array.from(fceummFixture!)]), tree.storage);
		expect(await getFceummCoreStatus(tree.storage)).toBe('installed');
		const core = await readFceummCore(tree.storage);
		expect(new Uint8Array(core)).toEqual(fceummFixture);
	});
});

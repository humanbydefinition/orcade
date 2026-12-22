import { storedZip } from '../../../harness/stored-zip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SNES_CORE_RELEASE } from '../../../../src/emulators/snes/core-release';
import {
	getSnesCoreStatus,
	importSnesCore,
	readSnesCore,
	removeSnesCore,
} from '../../../../src/emulators/snes/core-store';
import { coreFixtureBytes } from '../../../harness/core-fixtures';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const { byteLength, fileName, sha256 } = SNES_CORE_RELEASE;
const approvedDigest = Uint8Array.from(sha256.match(/../g)!, (byte) => Number.parseInt(byte, 16)).buffer;
const snesFixture = coreFixtureBytes('snes9x');

function syntheticWasm(): Uint8Array {
	const bytes = new Uint8Array(byteLength);
	bytes.set([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
	return bytes;
}

afterEach(() => vi.restoreAllMocks());

describe('local Snes9x core storage', () => {
	it('guides missing and invalid installations to Settings', async () => {
		const { root, storage } = createFakeOpfs();
		expect(await getSnesCoreStatus(storage)).toBe('missing');
		await expect(readSnesCore(storage)).rejects.toThrow(/Settings → Emulator cores/);
		await removeSnesCore(storage);
		expect(root.children.size).toBe(0);

		const invalid = createFakeOpfs();
		invalid.seedDir('emulator-cores', { [fileName]: Uint8Array.of(1, 2, 3) });
		expect(await getSnesCoreStatus(invalid.storage)).toBe('invalid');
		await expect(readSnesCore(invalid.storage)).rejects.toThrow(/installed Snes9x core is incompatible/);
	});

	it('imports a verified standalone WASM as one installation', async () => {
		const wasm = syntheticWasm();
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		const tree = createFakeOpfs();
		await importSnesCore(new Blob([Uint8Array.from(wasm)]), tree.storage);
		expect(tree.root.children.get('emulator-cores')?.files.get(fileName)?.bytes).toEqual(wasm);
		expect(await getSnesCoreStatus(tree.storage)).toBe('installed');
		const core = await readSnesCore(tree.storage);
		expect(new Uint8Array(core)).toEqual(wasm);
		await removeSnesCore(tree.storage);
		expect(await getSnesCoreStatus(tree.storage)).toBe('missing');
	});

	it('rejects incorrect lengths, digests, and oversized files before writing and preserves a previous installation', async () => {
		const tree = createFakeOpfs({ denyWrite: false });
		const directory = tree.seedDir('emulator-cores');
		const wasm = syntheticWasm();
		const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		await importSnesCore(new Blob([Uint8Array.from(wasm)]), tree.storage);
		expect(directory.files.get(fileName)?.bytes).toEqual(wasm);

		await expect(importSnesCore(new Blob([new Uint8Array(8)]), tree.storage)).rejects.toThrow(
			/Unsupported core file\. Choose the standalone snes9x\.wasm built for Orcade/
		);
		digest.mockResolvedValueOnce(new Uint8Array(32).buffer);
		await expect(
			importSnesCore(new File([new Uint8Array(byteLength)], 'snes9x.wasm'), tree.storage)
		).rejects.toThrow(/Unsupported core file/);
		const tooLarge = new Blob([new Uint8Array(3 * 1024 * 1024 + 1)]);
		const readTooLarge = vi.spyOn(tooLarge, 'arrayBuffer');
		await expect(importSnesCore(tooLarge, tree.storage)).rejects.toThrow(/Unsupported core file/);
		expect(readTooLarge).not.toHaveBeenCalled();
		expect(await getSnesCoreStatus(tree.storage)).toBe('installed');
		expect(new Uint8Array(await readSnesCore(tree.storage))).toEqual(syntheticWasm());
		expect(directory.files.get(fileName)?.bytes).toEqual(wasm);
	});

	it('rejects firmware files and ZIP packages without replacing a verified core', async () => {
		const tree = createFakeOpfs();
		const wasm = { name: 'snes9x.wasm', data: syntheticWasm() };
		const chip = { name: 'dsp1b.data.rom', data: new Uint8Array(0x800) };
		const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		await importSnesCore(new Blob([Uint8Array.from(wasm.data)]), tree.storage);
		digest.mockClear();

		for (const bytes of [Uint8Array.from(chip.data), storedZip([wasm]), storedZip([wasm, chip])]) {
			await expect(importSnesCore(new Blob([bytes]), tree.storage)).rejects.toThrow(/standalone snes9x/);
		}
		expect(digest).not.toHaveBeenCalled();
		expect(tree.root.children.get('emulator-cores')?.files.get(fileName)?.bytes).toEqual(wasm.data);
	});

	it('keeps the previous installation when a replacement fails to write', async () => {
		let deny = false;
		const tree = createFakeOpfs({ denyWrite: () => deny });
		const wasm = syntheticWasm();
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		await importSnesCore(new Blob([Uint8Array.from(wasm)]), tree.storage);
		const previous = tree.root.children.get('emulator-cores')?.files.get(fileName)?.bytes;
		expect(previous).toEqual(wasm);
		deny = true;
		const replacement = syntheticWasm();
		replacement[8] = 0x7f;
		await expect(importSnesCore(new Blob([Uint8Array.from(replacement)]), tree.storage)).rejects.toThrow(/denied/);
		expect(tree.root.children.get('emulator-cores')?.files.get(fileName)?.bytes).toEqual(previous);
		expect(await getSnesCoreStatus(tree.storage)).toBe('installed');
	});

	it('removes only snes9x.core and keeps saves and other cores', async () => {
		const tree = createFakeOpfs();
		const wasm = syntheticWasm();
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(approvedDigest);
		const saves = tree.seedDir('snes9x/snes.example', {
			'sram.bin': Uint8Array.of(1),
			'slot_9.state': Uint8Array.of(2),
		});
		const cores = tree.seedDir('emulator-cores', {
			'mgba.wasm': Uint8Array.of(3),
			'melonds.wasm': Uint8Array.of(4),
		});
		await importSnesCore(new Blob([Uint8Array.from(wasm)]), tree.storage);
		const core = await readSnesCore(tree.storage);
		await removeSnesCore(tree.storage);
		expect(tree.root.children.get('emulator-cores')?.files.has(fileName)).toBe(false);
		expect(cores.files.get('mgba.wasm')?.bytes).toEqual(Uint8Array.of(3));
		expect(cores.files.get('melonds.wasm')?.bytes).toEqual(Uint8Array.of(4));
		expect(saves.files.get('sram.bin')?.bytes).toEqual(Uint8Array.of(1));
		expect(saves.files.get('slot_9.state')?.bytes).toEqual(Uint8Array.of(2));
		// A running session keeps the bytes it already verified.
		expect(new Uint8Array(core)).toEqual(wasm);
		await expect(readSnesCore(tree.storage)).rejects.toThrow(/Settings → Emulator cores/);
		await importSnesCore(new Blob([Uint8Array.from(wasm)]), tree.storage);
		expect(await getSnesCoreStatus(tree.storage)).toBe('installed');
	});

	it.skipIf(!snesFixture)('accepts the real pinned fixture with real hashing', async () => {
		const tree = createFakeOpfs();
		await importSnesCore(new Blob([Uint8Array.from(snesFixture!)]), tree.storage);
		expect(await getSnesCoreStatus(tree.storage)).toBe('installed');
		const core = await readSnesCore(tree.storage);
		expect(new Uint8Array(core)).toEqual(snesFixture);
	});
});

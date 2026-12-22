// @vitest-environment jsdom
// @ts-expect-error Node builtins are available when tests run in Node.
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { importStoredDsBatterySave } from '../../../../src/emulators/melonds/battery-import';
import { saveNamespace } from '../../../../src/saves/namespace';
import { sha1Hex } from '../../../../src/shared/hash';
import { createFakeOpfs } from '../../../harness/fake-opfs';
import { createFakeWorker } from '../../../harness/fake-worker';
import '../../../setup/jsdom';

const coreStore = vi.hoisted(() => ({ readMelonDsCore: vi.fn() }));
vi.mock('../../../../src/emulators/melonds/core-store', () => coreStore);

const priorBattery = Uint8Array.of(42);
const autoSave = Uint8Array.of(13);
const manualSave = Uint8Array.of(88);
const payload = Uint8Array.of(4, 5, 6, 7);
const journalFile = '.orcade-battery-import-v1';

async function setup(respond: (message: Record<string, unknown>) => unknown = () => 4) {
	vi.stubGlobal('crypto', webcrypto);
	const rom = Uint8Array.of(1, 2, 3).buffer;
	const contentId = await sha1Hex(rom);
	const opfs = createFakeOpfs();
	const namespace = saveNamespace('nds', contentId);
	const dir = opfs.seedDir(`melonds/${namespace}`, {
		'sram.bin': priorBattery,
		'slot_9.state': autoSave,
		'slot_9.png': autoSave,
		'slot_0.state': manualSave,
	});
	const lockRequests: string[] = [];
	vi.stubGlobal('navigator', {
		storage: opfs.storage,
		locks: {
			request: async (name: string, _options: LockOptions, callback: LockGrantedCallback<void>) => {
				lockRequests.push(name);
				await callback({ name, mode: 'exclusive' });
			},
		},
	});
	const worker = createFakeWorker(respond);
	let constructs = 0;
	vi.stubGlobal(
		'Worker',
		class {
			constructor() {
				constructs += 1;
				return worker;
			}
		}
	);
	coreStore.readMelonDsCore.mockReset();
	coreStore.readMelonDsCore.mockResolvedValue(new ArrayBuffer(8));
	return { rom, contentId, opfs, dir, namespace, lockRequests, worker, constructs: () => constructs };
}

describe('stopped-game Nintendo DS battery import', () => {
	it('verifies the core, boots without SRAM or playback, commits through the save store, and terminates the worker', async () => {
		const env = await setup();
		await importStoredDsBatterySave({
			rom: env.rom,
			contentId: env.contentId,
			payload,
			storage: env.opfs.storage,
		});

		expect(coreStore.readMelonDsCore).toHaveBeenCalledWith(env.opfs.storage);
		expect(env.worker.messages).toEqual([expect.objectContaining({ type: 'boot', battery: null, rom: env.rom })]);
		expect(env.worker.messages.some((message) => message.type === 'playback')).toBe(false);
		expect(env.worker.messages.some((message) => message.type === 'input')).toBe(false);
		expect(env.worker.messages[0].core).toBeInstanceOf(ArrayBuffer);
		expect(env.worker.transfers[0]).toContain(env.worker.messages[0].core);
		expect(env.worker.transfers[0]).toContain(env.rom);
		expect(env.worker.terminated).toBe(1);
		expect(env.lockRequests).toEqual([`orcade.save.${env.namespace}`]);
		expect(env.dir.files.get('sram.bin')?.bytes).toEqual(payload);
		expect(env.dir.files.has('slot_9.state')).toBe(false);
		expect(env.dir.files.has('slot_9.png')).toBe(false);
		expect(env.dir.files.get('slot_0.state')?.bytes).toEqual(manualSave);
		expect(env.dir.files.has(journalFile)).toBe(false);
	});

	it('rejects a mismatched save size without touching SRAM or auto-save state', async () => {
		const env = await setup(() => 8);
		await expect(
			importStoredDsBatterySave({
				rom: env.rom,
				contentId: env.contentId,
				payload,
				storage: env.opfs.storage,
			})
		).rejects.toThrow(/save size does not match/);
		expect(env.worker.terminated).toBe(1);
		expect(env.lockRequests).toEqual([]);
		expect(env.dir.files.get('sram.bin')?.bytes).toEqual(priorBattery);
		expect(env.dir.files.get('slot_9.state')?.bytes).toEqual(autoSave);
		expect(env.dir.files.get('slot_0.state')?.bytes).toEqual(manualSave);
	});

	it.each(['missing', 'corrupt'] as const)(
		'leaves all save files and the journal untouched when the core is %s',
		async (kind) => {
			const env = await setup();
			const journal = env.dir.files.set(journalFile, { bytes: Uint8Array.of(1), lastModified: 100 });
			coreStore.readMelonDsCore.mockRejectedValueOnce(
				new Error(
					kind === 'missing'
						? 'The melonDS core is required to play Nintendo DS games. Open Settings → melonDS core.'
						: 'The installed melonDS core is incompatible. Open Settings → melonDS core.'
				)
			);
			await expect(
				importStoredDsBatterySave({
					rom: env.rom,
					contentId: env.contentId,
					payload,
					storage: env.opfs.storage,
				})
			).rejects.toThrow(/Settings → melonDS core/);
			expect(env.constructs()).toBe(0);
			expect(env.lockRequests).toEqual([]);
			expect(env.dir.files.get('sram.bin')?.bytes).toEqual(priorBattery);
			expect(env.dir.files.get('slot_9.state')?.bytes).toEqual(autoSave);
			expect(env.dir.files.get('slot_9.png')?.bytes).toEqual(autoSave);
			expect(env.dir.files.get('slot_0.state')?.bytes).toEqual(manualSave);
			expect(env.dir.files.get(journalFile)?.bytes).toEqual(Uint8Array.of(1));
			void journal;
		}
	);

	it('rejects a different ROM before spawning the temporary worker or opening the save store', async () => {
		const env = await setup();
		await expect(
			importStoredDsBatterySave({
				rom: Uint8Array.of(9).buffer,
				contentId: env.contentId,
				payload,
				storage: env.opfs.storage,
			})
		).rejects.toThrow(/needs the original ROM/);
		expect(env.constructs()).toBe(0);
		expect(env.lockRequests).toEqual([]);
		expect(env.dir.files.get('sram.bin')?.bytes).toEqual(priorBattery);
		expect(env.dir.files.get('slot_9.state')?.bytes).toEqual(autoSave);
	});

	it('terminates the worker and preserves saves when worker boot fails', async () => {
		const env = await setup(() => {
			throw new Error('boot failed');
		});
		await expect(
			importStoredDsBatterySave({
				rom: env.rom,
				contentId: env.contentId,
				payload,
				storage: env.opfs.storage,
			})
		).rejects.toThrow('boot failed');
		expect(env.worker.terminated).toBe(1);
		expect(env.lockRequests).toEqual([]);
		expect(env.dir.files.get('sram.bin')?.bytes).toEqual(priorBattery);
		expect(env.dir.files.get('slot_9.state')?.bytes).toEqual(autoSave);
		expect(env.dir.files.has(journalFile)).toBe(false);
	});
});

// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { MelonDsEngine } from '../../../../src/emulators/melonds/engine';
import { exportStateFile, importStateFile } from '../../../../src/session/save-operations';
import { createFakeOpfs } from '../../../harness/fake-opfs';
import { createFakeWorker } from '../../../harness/fake-worker';
import { retroArchState } from '../../../harness/retroarch-state';
import '../../../setup/jsdom';

const coreStore = vi.hoisted(() => ({ readMelonDsCore: vi.fn() }));
vi.mock('../../../../src/emulators/melonds/core-store', () => coreStore);

const incoming = Uint8Array.of(1, 2, 3, 4);
const storedBattery = Uint8Array.of(5, 6, 7, 8);
const header = new TextEncoder().encode('ORCADE-MELONDS-1\ntest-game\n');
const native = Uint8Array.from(new TextEncoder().encode('MELN\x0c\x00\x01\x00core payload'));
const autoPayload = Uint8Array.of(...native, 9, 10);
const autoState = Uint8Array.of(...header, ...autoPayload);
const thumbnail = Uint8Array.of(11);
const manualState = Uint8Array.of(12);
const savedState = Uint8Array.of(...native, 13, 14, 15);

async function startEngine(
	options: {
		priorBattery?: Uint8Array;
		replaceBattery?: () => boolean | Promise<boolean>;
		loadState?: (bytes: Uint8Array | undefined, external: boolean) => boolean;
		denyWrite?: boolean | ((fileName: string, directoryPath: string) => boolean);
		rom?: ArrayBuffer | Blob;
	} = {}
) {
	const opfs = createFakeOpfs({ denyWrite: options.denyWrite });
	const directory = opfs.seedDir('melonds/test-game', {
		...(options.priorBattery ? { 'sram.bin': options.priorBattery } : {}),
		'slot_9.state': autoState,
		'slot_9.png': thumbnail,
		'slot_0.state': manualState,
	});
	coreStore.readMelonDsCore.mockReset();
	coreStore.readMelonDsCore.mockResolvedValue(new ArrayBuffer(8));
	const replaceBattery = vi.fn(options.replaceBattery ?? (() => false));
	const readBattery = vi.fn(() => (options.priorBattery ? Uint8Array.of(0, 0, 0, 0) : null));
	const loadState = vi.fn(options.loadState ?? (() => true));
	const posted: Array<{ message: Record<string, unknown>; transfer: Transferable[] }> = [];
	const worker = {
		onmessage: (_event: { data: unknown }) => {},
		postMessage(message: Record<string, unknown>, transfer: Transferable[] = []) {
			const {
				id,
				type,
				bytes,
				external = false,
			} = message as {
				id?: number;
				type: string;
				bytes?: Uint8Array;
				external?: boolean;
			};
			posted.push({ message, transfer });
			if (id === undefined) return;
			let value: unknown;
			if (type === 'boot') value = incoming.length;
			if (type === 'battery') value = readBattery();
			if (type === 'save') value = savedState;
			if (type === 'load') value = { loaded: loadState(bytes, external), pixels: null };
			if (type === 'replaceBattery') {
				expect(bytes).toEqual(incoming);
				value = replaceBattery();
			}
			void Promise.resolve(value).then((result) =>
				this.onmessage({ data: { type: 'result', id, value: result } })
			);
		},
		terminate: vi.fn(),
	};
	vi.stubGlobal(
		'Worker',
		class {
			constructor() {
				return worker;
			}
		}
	);
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		}
	);
	vi.stubGlobal('navigator', {
		storage: opfs.storage,
		locks: {
			request: async (name: string, _options: LockOptions, callback: LockGrantedCallback<void>) =>
				callback({ name, mode: 'exclusive' }),
		},
	});
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
		callback(new Blob(['png'], { type: 'image/png' }));
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const engine = new MelonDsEngine(document.createElement('div'), {
		rom: options.rom ?? new ArrayBuffer(16),
		namespace: 'test-game',
		volume: 0,
		gamepads: false,
		persist: true,
	});
	onTestFinished(() => engine.destroy());
	await engine.start();

	return {
		engine,
		files: directory.files,
		loadState,
		readBattery,
		replaceBattery,
		posted,
		markBatteryDirty: () => worker.onmessage({ data: { type: 'batteryDirty' } }),
	};
}

describe('melonDS local core startup', () => {
	it('transfers the verified core buffer and keeps battery bytes untransferred', async () => {
		const { posted } = await startEngine({ priorBattery: storedBattery });
		const boot = posted.find(({ message }) => message.type === 'boot')!;
		expect(boot.message.core).toBeInstanceOf(ArrayBuffer);
		expect(boot.message.battery).toBeInstanceOf(Uint8Array);
		expect(boot.message.rom).toBeInstanceOf(ArrayBuffer);
		expect(boot.transfer).toContain(boot.message.core);
		expect(boot.transfer).toContain(boot.message.rom);
		expect(boot.transfer).not.toContain(boot.message.battery);
	});

	it('transfers only the core when the ROM payload is a Blob', async () => {
		const { posted } = await startEngine({ rom: new Blob([new Uint8Array(16)]) });
		const boot = posted.find(({ message }) => message.type === 'boot')!;
		expect(boot.message.rom).toBeInstanceOf(Blob);
		expect(boot.transfer).toContain(boot.message.core);
		expect(boot.transfer).toHaveLength(1);
	});

	it('verifies the core before opening save storage or posting a boot request', async () => {
		const opfs = createFakeOpfs();
		const lockRequests: string[] = [];
		const worker = createFakeWorker();
		coreStore.readMelonDsCore.mockReset();
		coreStore.readMelonDsCore.mockRejectedValueOnce(
			new Error('The melonDS core is required to play Nintendo DS games. Open Settings → melonDS core.')
		);
		vi.stubGlobal(
			'Worker',
			class {
				constructor() {
					return worker;
				}
			}
		);
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				disconnect() {}
			}
		);
		vi.stubGlobal('navigator', {
			storage: opfs.storage,
			locks: {
				request: async (name: string, _options: LockOptions, callback: LockGrantedCallback<void>) => {
					lockRequests.push(name);
					await callback({ name, mode: 'exclusive' });
				},
			},
		});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
		const engine = new MelonDsEngine(document.createElement('div'), {
			rom: new ArrayBuffer(16),
			namespace: 'test-game',
			volume: 0,
			gamepads: false,
			persist: true,
		});
		await expect(engine.start()).rejects.toThrow(/Settings → melonDS core/);
		expect(lockRequests).toEqual([]);
		expect(worker.messages).toEqual([]);
		expect(worker.terminated).toBe(1);
		expect(opfs.root.children.size).toBe(0);
		await engine.destroy();
	});
});

describe('melonDS battery save import', () => {
	it.each([
		{ label: 'without a prior SRAM file', priorBattery: undefined },
		{ label: 'with a prior SRAM file', priorBattery: storedBattery },
	])('preserves save files on rejection $label', async ({ priorBattery }) => {
		const { engine, files, replaceBattery } = await startEngine({ priorBattery });
		const autoSlot = engine.autoSlot();
		const batteryInfo = engine.batterySaveInfo();

		await expect(engine.importBatterySave(incoming)).rejects.toThrow(
			'The Nintendo DS core refused the battery save.'
		);

		expect(replaceBattery).toHaveBeenCalledOnce();
		expect(files.get('sram.bin')?.bytes).toEqual(priorBattery);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(files.get('slot_9.png')?.bytes).toEqual(thumbnail);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(engine.autoSlot()).toBe(autoSlot);
		expect(engine.batterySaveInfo()).toEqual(batteryInfo);
		await expect(engine.exportState(9)).resolves.toEqual(autoPayload);
	});

	it('stores accepted SRAM and clears only the auto-save slot', async () => {
		const { engine, files, replaceBattery } = await startEngine({
			priorBattery: storedBattery,
			replaceBattery: () => true,
		});

		await engine.importBatterySave(incoming);

		expect(replaceBattery).toHaveBeenCalledOnce();
		expect(files.get('sram.bin')?.bytes).toEqual(incoming);
		expect(files.has('slot_9.state')).toBe(false);
		expect(files.has('slot_9.png')).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(engine.autoSlot()).toBeNull();
	});

	it('removes a newly created SRAM entry when the first write fails', async () => {
		const { engine, files, replaceBattery } = await startEngine({ denyWrite: (name) => name === 'sram.bin' });

		await expect(engine.importBatterySave(incoming)).rejects.toThrow('denied');

		expect(replaceBattery).not.toHaveBeenCalled();
		expect(files.has('sram.bin')).toBe(false);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
	});

	it('stops the live core from saving after a failed commit marker write', async () => {
		let journalWrites = 0;
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { engine, files, replaceBattery } = await startEngine({
			priorBattery: storedBattery,
			replaceBattery: () => true,
			denyWrite: (name) => name === '.orcade-battery-import-v1' && ++journalWrites === 2,
		});

		await expect(engine.importBatterySave(incoming)).rejects.toThrow('Reopen the game to recover its saves.');

		expect(replaceBattery).toHaveBeenCalledOnce();
		expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		await expect(engine.save(9)).rejects.toThrow('Reopen the game to recover its saves.');
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
	});

	it('waits for battery import before flushing a dirty notification', async () => {
		let accept!: (accepted: boolean) => void;
		const accepting = new Promise<boolean>((resolve) => {
			accept = resolve;
		});
		let markReplacing!: () => void;
		const replacing = new Promise<void>((resolve) => {
			markReplacing = resolve;
		});
		const { engine, files, markBatteryDirty, readBattery } = await startEngine({
			priorBattery: storedBattery,
			replaceBattery: () => {
				markReplacing();
				return accepting;
			},
		});
		vi.useFakeTimers();

		const importing = engine.importBatterySave(incoming);
		await replacing;
		markBatteryDirty();
		await vi.advanceTimersByTimeAsync(2_000);
		accept(true);
		await importing;
		await vi.advanceTimersByTimeAsync(0);

		expect(readBattery).not.toHaveBeenCalled();
		expect(files.get('sram.bin')?.bytes).toEqual(incoming);
	});

	it('removes a stored manual slot state and thumbnail without affecting other saves', async () => {
		const { engine, files } = await startEngine({ priorBattery: storedBattery });
		await engine.save(2);
		files.set('slot_2.png', { bytes: thumbnail, lastModified: 100 });
		expect(files.has('slot_2.state')).toBe(true);
		expect(files.has('slot_2.png')).toBe(true);
		expect(engine.list().find((slot) => slot.slot === 2)?.savedAt).toEqual(expect.any(Number));

		await engine.remove(2);

		expect(engine.list().find((slot) => slot.slot === 2)?.savedAt).toBeNull();
		expect(files.has('slot_2.state')).toBe(false);
		expect(files.has('slot_2.png')).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(files.get('slot_9.png')?.bytes).toEqual(thumbnail);
		expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);
	});

	it('keeps a saved slot loadable when its thumbnail write fails', async () => {
		const { engine, files } = await startEngine({
			denyWrite: (name) => name.startsWith('slot_') && name.endsWith('.png'),
		});

		await expect(engine.save(2)).resolves.toBeUndefined();

		expect(files.get('slot_2.state')?.bytes).toEqual(Uint8Array.of(...header, ...savedState));
		expect(files.has('slot_2.png')).toBe(false);
		expect(engine.list().find((slot) => slot.slot === 2)?.savedAt).toEqual(expect.any(Number));
		await expect(engine.load(2)).resolves.toBe(true);
		await expect(engine.exportState(2)).resolves.toEqual(savedState);
	});

	it('reports a storage failure after core acceptance while keeping the stored slot authoritative', async () => {
		const { engine, files } = await startEngine({
			denyWrite: (name) => name === 'slot_2.state',
		});

		await expect(engine.importState(2, native)).rejects.toThrow('denied');

		expect(files.has('slot_2.state')).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
	});
});

describe('melonDS state exchange', () => {
	it.each([
		{ source: 'desktop melonDS', file: native },
		{ source: 'RetroArch melonDS DS', file: retroArchState(native) },
	])('imports a compatible $source file and exports a raw .state file', async ({ file }) => {
		const { engine, files, loadState } = await startEngine({ priorBattery: storedBattery });
		await expect(importStateFile(engine, 1, file, 'nds')).resolves.toBe(true);
		expect(loadState).toHaveBeenLastCalledWith(native, true);
		expect(files.get('slot_1.state')?.bytes).toEqual(Uint8Array.of(...header, ...native));
		expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);

		await expect(exportStateFile(engine, 1, 'Transfer.nds')).resolves.toEqual({
			bytes: native,
			fileName: 'Transfer.state1',
		});
		await expect(engine.load(1)).resolves.toBe(true);
		expect(loadState).toHaveBeenLastCalledWith(native, false);
	});

	it('keeps existing slot data and metadata when a native import is rejected', async () => {
		const { engine, files } = await startEngine({ loadState: () => false });
		const before = engine.list()[0];

		await expect(importStateFile(engine, 0, retroArchState(native), 'nds')).resolves.toBe(false);

		expect(engine.list()[0]).toBe(before);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(files.has('slot_0.png')).toBe(false);
	});

	it('rejects an internal slot file as a portable import', async () => {
		const { engine, loadState } = await startEngine();

		await expect(engine.importState(1, Uint8Array.of(...header, ...native))).resolves.toBe(false);
		expect(loadState).not.toHaveBeenCalled();
	});
});

// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { FceummEngine } from '../../../../src/emulators/fceumm/engine';
import { exportStateFile, importStateFile } from '../../../../src/session/save-operations';
import { createFakeOpfs } from '../../../harness/fake-opfs';
import { retroArchState } from '../../../harness/retroarch-state';
import '../../../setup/jsdom';

const coreStore = vi.hoisted(() => ({ readFceummCore: vi.fn() }));
vi.mock('../../../../src/emulators/fceumm/core-store', () => coreStore);

const incoming = new Uint8Array(8).fill(7);
const storedBattery = Uint8Array.of(5, 6, 7, 8, 9, 10, 11, 12);
const native = Uint8Array.from(new TextEncoder().encode('FCS\x04\x00\x00\x00\x00core payload'));
const autoState = Uint8Array.of(...native, 9, 10);
const thumbnail = Uint8Array.of(11);
const manualState = Uint8Array.of(...native, 12);
const savedState = Uint8Array.of(...native, 13, 14, 15);
const bootInfo = { batteryCapacity: 8, fps: 60.0988, sampleRate: 48000, width: 256, height: 240 };
const journalFile = '.orcade-battery-import-v1';

type LockManager = {
	request: (name: string, options: LockOptions, callback: (lock: Lock | null) => unknown) => Promise<unknown>;
};

function makeLockManager(held = new Set<string>()): LockManager {
	return {
		request: async (name, options, callback) => {
			if (options.ifAvailable && held.has(name)) {
				await callback(null);
				return;
			}
			held.add(name);
			try {
				await callback({ name, mode: 'exclusive' } as Lock);
			} finally {
				held.delete(name);
			}
		},
	};
}

async function startEngine(
	options: {
		priorBattery?: Uint8Array;
		replaceBattery?: () => boolean | Promise<boolean>;
		loadState?: (bytes: Uint8Array) => boolean;
		denyWrite?: boolean | ((fileName: string, directoryPath: string) => boolean);
		rom?: ArrayBuffer | Blob;
		locks?: LockManager;
		storage?: ReturnType<typeof createFakeOpfs>;
		volume?: number;
	} = {}
) {
	const opfs = options.storage ?? createFakeOpfs({ denyWrite: options.denyWrite });
	const path = 'fceumm/test-game';
	const directory =
		opfs.dirs.get(path) ??
		opfs.seedDir(path, {
			...(options.priorBattery ? { 'sram.bin': options.priorBattery } : {}),
			'slot_9.state': autoState,
			'slot_9.png': thumbnail,
			'slot_0.state': manualState,
		});
	coreStore.readFceummCore.mockReset();
	coreStore.readFceummCore.mockResolvedValue(new ArrayBuffer(8));
	const replaceBattery = vi.fn(options.replaceBattery ?? (() => true));
	const readBattery = vi.fn(() => Uint8Array.of(21, 22, 23, 24, 25, 26, 27, 28));
	const loadState = vi.fn(options.loadState ?? (() => true));
	const posted: Array<{ message: Record<string, unknown>; transfer: Transferable[] }> = [];
	const worker = {
		onmessage: (_event: { data: unknown }) => {},
		postMessage(message: Record<string, unknown>, transfer: Transferable[] = []) {
			const { id, type, bytes } = message as { id?: number; type: string; bytes?: Uint8Array };
			posted.push({ message, transfer });
			if (id === undefined) return;
			let value: unknown;
			if (type === 'boot') value = bootInfo;
			if (type === 'battery') value = readBattery();
			if (type === 'save') value = savedState;
			if (type === 'load') value = { loaded: loadState(bytes!), pixels: null };
			if (type === 'replaceBattery') value = Promise.resolve().then(replaceBattery);
			void Promise.resolve(value).then(
				(result) => this.onmessage({ data: { type: 'result', id, value: result } }),
				(error: Error) => this.onmessage({ data: { type: 'error', id, message: error.message } })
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
		locks: options.locks ?? makeLockManager(),
	});
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		fillRect: () => {},
	} as unknown as CanvasRenderingContext2D);
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
		callback(new Blob(['png'], { type: 'image/png' }));
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const target = document.createElement('div');
	const engine = new FceummEngine(target, {
		rom: options.rom ?? new ArrayBuffer(16),
		namespace: 'test-game',
		volume: options.volume ?? 0,
		gamepads: false,
		persist: true,
	});
	onTestFinished(() => engine.destroy());
	await engine.start();

	return {
		engine,
		canvas: target.querySelector('canvas')!,
		directory,
		files: directory.files,
		loadState,
		readBattery,
		replaceBattery,
		posted,
		worker,
		markBatteryDirty: () => worker.onmessage({ data: { type: 'batteryDirty' } }),
	};
}

describe('FCEUmm local core startup', () => {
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
		const locks: LockManager = {
			request: async (name, _options, callback) => {
				lockRequests.push(name);
				await callback({ name, mode: 'exclusive' } as Lock);
			},
		};
		const capturedWorker = { messages: [] as unknown[], terminate: vi.fn() };
		coreStore.readFceummCore.mockReset();
		coreStore.readFceummCore.mockRejectedValueOnce(
			new Error(
				'The FCEUmm core is required to play NES games. Open Settings → Emulator cores to import it, then press Play.'
			)
		);
		vi.stubGlobal(
			'Worker',
			class {
				constructor() {
					return {
						onmessage: null,
						postMessage(message: unknown) {
							capturedWorker.messages.push(message);
						},
						terminate: capturedWorker.terminate,
					};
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
		vi.stubGlobal('navigator', { storage: opfs.storage, locks });
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
			fillRect: () => {},
		} as unknown as CanvasRenderingContext2D);
		const engine = new FceummEngine(document.createElement('div'), {
			rom: new ArrayBuffer(16),
			namespace: 'test-game',
			volume: 0,
			gamepads: false,
			persist: true,
		});
		await expect(engine.start()).rejects.toThrow(/Settings → Emulator cores/);
		expect(lockRequests).toEqual([]);
		expect(capturedWorker?.messages).toEqual([]);
		expect(capturedWorker?.terminate).toHaveBeenCalledOnce();
		expect(opfs.root.children.size).toBe(0);
		await engine.destroy();
	});

	it('holds the save lock until destroy, then a new engine can start', async () => {
		const storage = createFakeOpfs();
		const locks = makeLockManager();
		const first = await startEngine({ storage, locks });
		await expect(
			startEngine({ storage, locks }).catch((error: unknown) => {
				throw error;
			})
		).rejects.toThrow(/still in use/);
		await first.engine.destroy();
		const second = await startEngine({ storage, locks });
		expect(second.engine.batterySaveInfo().supported).toBe(true);
	});
});

describe('FCEUmm battery saves', () => {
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
		expect(files.has(journalFile)).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(engine.autoSlot()).toBeNull();
		expect(engine.batterySaveInfo()).toMatchObject({ supported: true, size: 8 });
	});

	it('rejects an oversized payload before touching storage or the core', async () => {
		const { engine, files, replaceBattery } = await startEngine({ priorBattery: storedBattery });
		const before = engine.batterySaveInfo();

		await expect(engine.importBatterySave(new Uint8Array(9))).rejects.toThrow(/does not match this NES game/);

		expect(replaceBattery).not.toHaveBeenCalled();
		expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(engine.batterySaveInfo()).toEqual(before);
	});

	it.each([storedBattery, undefined])('rolls back a refused replacement with prior SRAM %j', async (prior) => {
		const { engine, files, replaceBattery } = await startEngine({
			priorBattery: prior,
			replaceBattery: () => false,
		});
		const before = engine.batterySaveInfo();
		const previousAuto = engine.autoSlot();

		await expect(engine.importBatterySave(incoming)).rejects.toThrow('The NES core refused the battery save.');

		expect(replaceBattery).toHaveBeenCalledOnce();
		expect(files.get('sram.bin')?.bytes).toEqual(prior);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(files.get('slot_9.png')?.bytes).toEqual(thumbnail);
		expect(files.has(journalFile)).toBe(false);
		expect(engine.autoSlot()).toBe(previousAuto);
		expect(engine.batterySaveInfo()).toEqual(before);
	});

	it('keeps prior files when writing incoming SRAM fails before contacting the core', async () => {
		let sramWrites = 0;
		const { engine, files, replaceBattery } = await startEngine({
			priorBattery: storedBattery,
			denyWrite: (name) => name === 'sram.bin' && ++sramWrites === 1,
		});

		await expect(engine.importBatterySave(incoming)).rejects.toThrow('denied');

		expect(replaceBattery).not.toHaveBeenCalled();
		expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(files.has(journalFile)).toBe(false);
	});

	it.each(['worker reply', 'commit marker'])(
		'stops the session if the %s fails after contacting the core',
		async (stage) => {
			let journalWrites = 0;
			const { engine, files, readBattery, markBatteryDirty } = await startEngine({
				priorBattery: storedBattery,
				denyWrite: (name) => stage === 'commit marker' && name === journalFile && ++journalWrites === 2,
				replaceBattery: () => {
					if (stage === 'worker reply') throw new Error('Worker could not acknowledge SRAM.');
					return true;
				},
			});
			const before = engine.batterySaveInfo();
			markBatteryDirty();

			await expect(engine.importBatterySave(incoming)).rejects.toThrow('Reopen the game to recover its saves.');
			expect(engine.batterySaveInfo()).toEqual(before);
			await expect(engine.save(9)).rejects.toThrow('Reopen the game');
			await engine.destroy();

			expect(readBattery).not.toHaveBeenCalled();
			expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);
			expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
			expect(files.has(journalFile)).toBe(false);
		}
	);

	it('leaves recoverable backups if rollback fails and restores them on the next boot', async () => {
		let sramWrites = 0;
		const storage = createFakeOpfs({ denyWrite: (name) => name === 'sram.bin' && ++sramWrites === 2 });
		const locks = makeLockManager();
		const { engine, files, readBattery, markBatteryDirty } = await startEngine({
			storage,
			locks,
			priorBattery: storedBattery,
			replaceBattery: () => false,
		});
		markBatteryDirty();

		await expect(engine.importBatterySave(incoming)).rejects.toThrow(
			'The previous save files could not be fully restored.'
		);
		await engine.destroy();

		expect(readBattery).not.toHaveBeenCalled();
		expect(files.get('sram.bin')?.bytes).toEqual(incoming);
		expect(files.has(journalFile)).toBe(true);

		const reopened = await startEngine({ storage, locks });
		const boot = reopened.posted.find(({ message }) => message.type === 'boot')!;
		expect(boot.message.battery).toEqual(storedBattery);
		expect(reopened.engine.autoSlot()?.savedAt).toBe(100);
		expect(files.has(journalFile)).toBe(false);
	});

	it('keeps committed SRAM and clears stale auto-save on reopen if state removal fails', async () => {
		const storage = createFakeOpfs();
		const locks = makeLockManager();
		const { engine, directory, files, readBattery, markBatteryDirty } = await startEngine({
			storage,
			locks,
			priorBattery: storedBattery,
		});
		const remove = directory.handle.removeEntry.bind(directory.handle);
		const denied = vi
			.spyOn(directory.handle, 'removeEntry')
			.mockImplementation((name) =>
				name === 'slot_9.state' ? Promise.reject(new Error('State removal denied.')) : remove(name)
			);

		await expect(engine.importBatterySave(incoming)).rejects.toThrow(
			'Battery save imported. Reopen the game to finish save recovery.'
		);
		expect(engine.autoSlot()).toBeNull();
		await expect(engine.save(9)).rejects.toThrow('finish save recovery');
		await expect(engine.remove(0)).rejects.toThrow('finish save recovery');
		markBatteryDirty();
		await engine.destroy();
		expect(readBattery).not.toHaveBeenCalled();
		expect(files.get('sram.bin')?.bytes).toEqual(incoming);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(files.has(journalFile)).toBe(true);
		denied.mockRestore();

		const reopened = await startEngine({ storage, locks });
		const boot = reopened.posted.find(({ message }) => message.type === 'boot')!;
		expect(boot.message.battery).toEqual(incoming);
		expect(reopened.engine.autoSlot()).toBeNull();
		expect(files.has('slot_9.state')).toBe(false);
		expect(files.has('slot_9.png')).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(files.has(journalFile)).toBe(false);
	});

	it('completes an import if only removal of the replaceable thumbnail fails', async () => {
		const { engine, directory, files } = await startEngine({ priorBattery: storedBattery });
		const remove = directory.handle.removeEntry.bind(directory.handle);
		vi.spyOn(directory.handle, 'removeEntry').mockImplementation((name) =>
			name === 'slot_9.png' ? Promise.reject(new Error('Thumbnail removal denied.')) : remove(name)
		);

		await expect(engine.importBatterySave(incoming)).resolves.toBeUndefined();

		expect(engine.autoSlot()).toBeNull();
		expect(files.get('sram.bin')?.bytes).toEqual(incoming);
		expect(files.has('slot_9.state')).toBe(false);
		expect(files.get('slot_9.png')?.bytes).toEqual(thumbnail);
		expect(files.has(journalFile)).toBe(false);
	});

	it('flushes dirty SRAM after the debounce window and on pause', async () => {
		const { engine, files, markBatteryDirty, readBattery } = await startEngine({ priorBattery: storedBattery });
		markBatteryDirty();
		await vi.waitFor(() => expect(files.get('sram.bin')?.bytes).toEqual(readBattery()), {
			timeout: 4000,
			interval: 50,
		});
		expect(readBattery).toHaveBeenCalled();

		readBattery.mockReturnValueOnce(Uint8Array.of(31, 32, 33, 34, 35, 36, 37, 38));
		markBatteryDirty();
		engine.pause('test');
		await vi.waitFor(() => expect(files.get('sram.bin')?.bytes?.[0]).toBe(31));
		engine.resume('test');
	});

	it('exports live battery bytes through the worker', async () => {
		const { engine, readBattery } = await startEngine({ priorBattery: storedBattery });
		await expect(engine.exportBatterySave()).resolves.toEqual(readBattery());
	});
});

describe('FCEUmm audio activation', () => {
	it('resumes suspended audio on a canvas click and reuses the worklet', async () => {
		const gain = { gain: { value: 0 }, connect: vi.fn() };
		const postMessage = vi.fn();
		const context = {
			state: 'suspended',
			resume: vi
				.fn(async () => {
					context.state = 'running';
				})
				.mockResolvedValueOnce(undefined),
			close: vi.fn(async () => {}),
			audioWorklet: { addModule: vi.fn(async () => {}) },
			createGain: () => gain,
			destination: {},
		};
		const AudioContext = vi.fn(function () {
			return context;
		});
		const AudioWorkletNode = vi.fn(function () {
			return { connect: () => gain, port: { postMessage } };
		});
		vi.stubGlobal('AudioContext', AudioContext);
		vi.stubGlobal('AudioWorkletNode', AudioWorkletNode);
		const { engine, canvas } = await startEngine({ volume: 0.5 });

		expect(context.state).toBe('suspended');
		canvas.click();
		canvas.click();

		expect(context.state).toBe('running');
		expect(context.resume).toHaveBeenCalledTimes(2);
		expect(AudioContext).toHaveBeenCalledOnce();
		expect(AudioWorkletNode).toHaveBeenCalledOnce();
		expect(postMessage).toHaveBeenCalledOnce();

		context.state = 'suspended';
		await engine.destroy();
		canvas.click();
		expect(context.resume).toHaveBeenCalledTimes(2);
		expect(context.close).toHaveBeenCalledOnce();
	});
});

describe('FCEUmm state exchange', () => {
	it.each([
		{ source: 'raw FCEUmm', file: native },
		{ source: 'RetroArch FCEUmm', file: retroArchState(native) },
	])('imports a compatible $source file and exports a raw .state file', async ({ file }) => {
		const { engine, files, loadState } = await startEngine({ priorBattery: storedBattery });
		await expect(importStateFile(engine, 1, file, 'nes')).resolves.toBe(true);
		expect(loadState).toHaveBeenLastCalledWith(native);
		expect(files.get('slot_1.state')?.bytes).toEqual(native);
		expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);

		await expect(exportStateFile(engine, 1, 'Transfer.nes')).resolves.toEqual({
			bytes: native,
			fileName: 'Transfer.state1',
		});
		await expect(engine.load(1)).resolves.toBe(true);
	});

	it('keeps existing slot data and metadata when an import is rejected', async () => {
		const { engine, files } = await startEngine({ loadState: () => false });
		const before = engine.list()[0];

		await expect(importStateFile(engine, 0, retroArchState(native), 'nes')).resolves.toBe(false);

		expect(engine.list()[0]).toBe(before);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(files.has('slot_0.png')).toBe(false);
	});

	it('removes a stored manual slot state and thumbnail without affecting other saves', async () => {
		const { engine, files } = await startEngine({ priorBattery: storedBattery });
		await engine.save(2);
		files.set('slot_2.png', { bytes: thumbnail, lastModified: 100 });
		expect(files.has('slot_2.state')).toBe(true);
		expect(files.has('slot_2.png')).toBe(true);

		await engine.remove(2);

		expect(engine.list().find((slot) => slot.slot === 2)?.savedAt).toBeNull();
		expect(files.has('slot_2.state')).toBe(false);
		expect(files.has('slot_2.png')).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(files.get('sram.bin')?.bytes).toEqual(storedBattery);
	});

	it('keeps a saved slot loadable when its thumbnail write fails', async () => {
		const { engine, files } = await startEngine({
			denyWrite: (name) => name.startsWith('slot_') && name.endsWith('.png'),
		});

		await expect(engine.save(2)).resolves.toBeUndefined();

		expect(files.get('slot_2.state')?.bytes).toEqual(savedState);
		expect(files.has('slot_2.png')).toBe(false);
		expect(engine.list().find((slot) => slot.slot === 2)?.savedAt).toEqual(expect.any(Number));
		await expect(engine.load(2)).resolves.toBe(true);
		await expect(engine.exportState(2)).resolves.toEqual(savedState);
	});

	it('reports a storage failure after core acceptance while keeping stored slots authoritative', async () => {
		const { engine, files } = await startEngine({
			denyWrite: (name) => name === 'slot_2.state',
		});

		await expect(engine.importState(2, native)).rejects.toThrow('denied');

		expect(files.has('slot_2.state')).toBe(false);
		expect(files.get('slot_0.state')?.bytes).toEqual(manualState);
	});
});

import { describe, expect, it, vi } from 'vitest';
import { MelonDsSaveStore, type SaveLockManager } from '../../../../src/emulators/melonds/save-store';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const storedBattery = Uint8Array.of(5, 6, 7, 8);
const incoming = Uint8Array.of(1, 2, 3, 4);
const autoState = Uint8Array.of(9, 10);
const autoThumbnail = Uint8Array.of(11);
const manualState = Uint8Array.of(12, 13);
const journalFile = '.orcade-battery-import-v1';

function openableStore(tree: ReturnType<typeof createFakeOpfs>, namespace: string): MelonDsSaveStore {
	return new MelonDsSaveStore({
		namespace,
		storage: tree.storage,
		persist: true,
		locks: { request: async (name, _opts, callback) => callback({ name, mode: 'exclusive' } as Lock) },
	});
}

function waitAtStep() {
	let enter!: () => void;
	const reached = new Promise<void>((resolve) => {
		enter = resolve;
	});
	const pause = (): Promise<never> => {
		enter();
		// The frame stops here. The old operation never gets to run cleanup.
		return new Promise<never>(() => {});
	};
	return { reached, pause };
}

describe('MelonDsSaveStore', () => {
	it('acquires the namespace lock, opens OPFS, and releases it', async () => {
		const tree = createFakeOpfs();
		const requested: string[] = [];
		const locks: SaveLockManager = {
			request: async (name, _options, callback) => {
				requested.push(name);
				await callback({
					name,
					mode: 'exclusive',
					onabort: null,
				} as unknown as Lock);
			},
		};
		const store = new MelonDsSaveStore({
			namespace: 'nds.test',
			storage: tree.storage,
			locks,
			persist: true,
		});
		await store.open();
		expect(requested).toEqual(['orcade.save.nds.test']);
		expect(store.hasLock).toBe(true);
		expect(store.directoryHandle).not.toBeNull();
		store.releaseLock();
		expect(store.hasLock).toBe(false);
	});

	it('rejects when the lock is held elsewhere or unavailable', async () => {
		const tree = createFakeOpfs();
		const busy = new MelonDsSaveStore({
			namespace: 'nds.busy',
			storage: tree.storage,
			locks: {
				request: async (_name, _options, callback) => {
					await callback(null);
				},
			},
			persist: true,
		});
		await expect(busy.open()).rejects.toThrow('still in use');

		const noLocks = new MelonDsSaveStore({
			namespace: 'nds.nolock',
			storage: tree.storage,
			locks: null,
			persist: true,
		});
		await expect(noLocks.open()).rejects.toThrow('locking is unavailable');
	});

	it('releases the lock when OPFS directory access fails', async () => {
		let callbacks = 0;
		const locks: SaveLockManager = {
			request: async (_name, _options, callback) => {
				callbacks += 1;
				await callback({
					name: 'lock',
					mode: 'exclusive',
					onabort: null,
				} as unknown as Lock);
			},
		};
		const store = new MelonDsSaveStore({
			namespace: 'nds.fail',
			storage: { getDirectory: async () => Promise.reject(new Error('denied')) },
			locks,
			persist: true,
		});
		await expect(store.open()).rejects.toThrow('save storage is unavailable');
		expect(callbacks).toBe(1);
		expect(store.hasLock).toBe(false);
	});

	it('reads and writes slot files and clears auto-save files', async () => {
		const tree = createFakeOpfs();
		const dir = tree.seedDir('melonds/nds.slot', {
			'sram.bin': storedBattery,
			'slot_9.state': autoState,
			'slot_9.png': autoThumbnail,
		});
		const store = new MelonDsSaveStore({
			namespace: 'nds.slot',
			storage: tree.storage,
			persist: true,
			locks: { request: async (name, _opts, callback) => callback({ name, mode: 'exclusive' } as Lock) },
		});
		await store.open();
		expect(await store.readBattery()).toEqual({ bytes: storedBattery, savedAt: 100 });
		await store.writeSlotState(2, manualState);
		await store.writeSlotThumbnail(2, new Blob([autoThumbnail], { type: 'image/png' }));
		expect(dir.files.get('slot_2.state')?.bytes).toEqual(manualState);
		expect(new Uint8Array(await (await store.readSlot(2))!.thumbnail!.arrayBuffer())).toEqual(autoThumbnail);
		await store.writeSlotThumbnail(2, null);
		expect(await store.readSlot(2)).toMatchObject({ thumbnail: null });
		await store.clearAutoSave();
		expect(dir.files.has('slot_9.state')).toBe(false);
		expect(dir.files.has('slot_9.png')).toBe(false);
		await store.writeBattery(incoming);
		expect(dir.files.get('sram.bin')?.bytes).toEqual(incoming);
		store.releaseLock();
	});

	it('installs accepted SRAM and clears auto state without touching manual slots', async () => {
		const tree = createFakeOpfs();
		const dir = tree.seedDir('melonds/nds.accept', {
			'sram.bin': storedBattery,
			'slot_9.state': autoState,
			'slot_9.png': autoThumbnail,
			'slot_0.state': manualState,
		});
		const store = new MelonDsSaveStore({
			namespace: 'nds.accept',
			storage: tree.storage,
			persist: true,
			locks: null,
		});
		// Non-persistent stores keep saves in memory; use persist false check separately below.
		expect(await store.readBattery()).toBeNull();
		const persistent = new MelonDsSaveStore({
			namespace: 'nds.accept',
			storage: tree.storage,
			persist: true,
			locks: { request: async (name, _opts, callback) => callback({ name, mode: 'exclusive' } as Lock) },
		});
		await persistent.open();
		const replace = vi.fn(async () => true);
		await persistent.replaceBattery(incoming, replace);
		expect(replace).toHaveBeenCalledOnce();
		expect(dir.files.get('sram.bin')?.bytes).toEqual(incoming);
		expect(dir.files.has('slot_9.state')).toBe(false);
		expect(dir.files.has('slot_9.png')).toBe(false);
		expect(dir.files.get('slot_0.state')?.bytes).toEqual(manualState);
		persistent.releaseLock();
	});

	it('restores prior SRAM bytes or absence and auto state on core rejection', async () => {
		for (const prior of [storedBattery, undefined]) {
			const tree = createFakeOpfs();
			const dir = tree.seedDir('melonds/nds.reject', {
				...(prior ? { 'sram.bin': prior } : {}),
				'slot_9.state': autoState,
				'slot_9.png': autoThumbnail,
			});
			const store = new MelonDsSaveStore({
				namespace: 'nds.reject',
				storage: tree.storage,
				persist: true,
				locks: { request: async (name, _opts, callback) => callback({ name, mode: 'exclusive' } as Lock) },
			});
			await store.open();
			await expect(
				store.replaceBattery(incoming, async () => {
					throw new Error('core refused');
				})
			).rejects.toThrow('core refused');
			expect(dir.files.get('sram.bin')?.bytes).toEqual(prior);
			expect(dir.files.has('sram.bin')).toBe(prior !== undefined);
			expect(dir.files.get('slot_9.state')?.bytes).toEqual(autoState);
			expect(dir.files.get('slot_9.png')?.bytes).toEqual(autoThumbnail);
			store.releaseLock();
		}
	});

	it('removes a failed first slot write and preserves a valid slot on overwrite failure', async () => {
		const tree = createFakeOpfs({ denyWrite: true });
		const dir = tree.seedDir('melonds/nds.slot-failure', {
			'slot_0.state': manualState,
			'slot_1.state': new Uint8Array(0),
		});
		const store = openableStore(tree, 'nds.slot-failure');
		await store.open();

		await expect(store.writeSlotState(2, incoming)).rejects.toThrow('denied');
		await expect(store.writeSlotState(0, incoming)).rejects.toThrow('denied');
		expect(dir.files.has('slot_2.state')).toBe(false);
		expect(dir.files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(await store.readSlot(1)).toBeNull();
		store.releaseLock();
	});

	it.each([storedBattery, undefined])('rolls back an interrupted import with prior SRAM %j', async (prior) => {
		const tree = createFakeOpfs();
		const dir = tree.seedDir('melonds/nds.pending', {
			...(prior ? { 'sram.bin': prior } : {}),
			'slot_9.state': autoState,
			'slot_9.png': autoThumbnail,
		});
		const store = openableStore(tree, 'nds.pending');
		await store.open();
		const core = waitAtStep();
		const importing = store.replaceBattery(incoming, core.pause);
		await Promise.race([
			core.reached,
			importing.then(() => {
				throw new Error('The import finished before the core accepted it.');
			}),
		]);
		const stateWhileWaiting = dir.files.get('slot_9.state')?.bytes;
		store.releaseLock();

		const reopened = openableStore(tree, 'nds.pending');
		await reopened.open();
		expect(stateWhileWaiting).toEqual(autoState);
		expect((await reopened.readBattery())?.bytes).toEqual(prior);
		expect(dir.files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(dir.files.get('slot_9.png')?.bytes).toEqual(autoThumbnail);
		expect(dir.files.has(journalFile)).toBe(false);
		reopened.releaseLock();
	});

	it('discards an empty journal left before the first journal write commits', async () => {
		const tree = createFakeOpfs();
		const dir = tree.seedDir('melonds/nds.empty-journal', {
			[journalFile]: new Uint8Array(0),
			'sram.bin': storedBattery,
			'slot_9.state': autoState,
		});
		const store = openableStore(tree, 'nds.empty-journal');
		await store.open();

		expect((await store.readBattery())?.bytes).toEqual(storedBattery);
		expect(dir.files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(dir.files.has(journalFile)).toBe(false);
		store.releaseLock();
	});

	it('finishes a committed import interrupted during auto-save cleanup', async () => {
		const tree = createFakeOpfs();
		const dir = tree.seedDir('melonds/nds.committed', {
			'sram.bin': storedBattery,
			'slot_9.state': autoState,
			'slot_9.png': autoThumbnail,
			'slot_0.state': manualState,
		});
		const store = openableStore(tree, 'nds.committed');
		await store.open();
		const cleanup = waitAtStep();
		const remove = dir.handle.removeEntry.bind(dir.handle);
		const delayed = vi
			.spyOn(dir.handle, 'removeEntry')
			.mockImplementation((name) => (name === 'slot_9.png' ? cleanup.pause() : remove(name)));
		const importing = store.replaceBattery(incoming, async () => true);
		await Promise.race([
			cleanup.reached,
			importing.then(() => {
				throw new Error('The import finished before clearing the auto-save thumbnail.');
			}),
		]);
		delayed.mockRestore();
		store.releaseLock();

		const reopened = openableStore(tree, 'nds.committed');
		const denied = vi
			.spyOn(dir.handle, 'removeEntry')
			.mockImplementation((name) =>
				name === 'slot_9.png' ? Promise.reject(new Error('thumbnail removal denied')) : remove(name)
			);
		await expect(reopened.open()).rejects.toThrow('thumbnail removal denied');
		expect(reopened.hasLock).toBe(false);
		expect(dir.files.has(journalFile)).toBe(true);
		denied.mockRestore();

		await reopened.open();
		expect((await reopened.readBattery())?.bytes).toEqual(incoming);
		expect(await reopened.readSlot(9)).toBeNull();
		expect(dir.files.has('slot_9.png')).toBe(false);
		expect(dir.files.get('slot_0.state')?.bytes).toEqual(manualState);
		expect(dir.files.has(journalFile)).toBe(false);
		reopened.releaseLock();
	});

	it('reports rollback write failures as an AggregateError', async () => {
		let failWrites = false;
		const tree = createFakeOpfs({ denyWrite: () => failWrites });
		const dir = tree.seedDir('melonds/nds.rollback', {
			'sram.bin': storedBattery,
			'slot_9.state': autoState,
		});
		const store = new MelonDsSaveStore({
			namespace: 'nds.rollback',
			storage: tree.storage,
			persist: true,
			locks: { request: async (name, _opts, callback) => callback({ name, mode: 'exclusive' } as Lock) },
		});
		await store.open();
		const failure = await store
			.replaceBattery(incoming, async () => {
				failWrites = true;
				return false;
			})
			.then(
				() => null,
				(error: unknown) => error
			);
		expect(failure).toBeInstanceOf(AggregateError);
		expect((failure as Error).message).toMatch(/refused the battery save[\s\S]*could not be fully restored/);
		expect(dir.files.get('sram.bin')?.bytes).toEqual(incoming);
		store.releaseLock();

		const reopened = openableStore(tree, 'nds.rollback');
		await expect(reopened.open()).rejects.toThrow('denied');
		expect(reopened.hasLock).toBe(false);
		expect(dir.files.has(journalFile)).toBe(true);

		failWrites = false;
		await reopened.open();
		expect((await reopened.readBattery())?.bytes).toEqual(storedBattery);
		expect(dir.files.get('slot_9.state')?.bytes).toEqual(autoState);
		expect(dir.files.has(journalFile)).toBe(false);
		reopened.releaseLock();
	});
});

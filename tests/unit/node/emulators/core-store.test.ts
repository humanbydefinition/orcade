import { describe, expect, it, vi } from 'vitest';
import { createCoreStore, type CoreStoreDefinition } from '../../../../src/emulators/core-store';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const bytesDefinition: CoreStoreDefinition<ArrayBuffer> = {
	fileName: 'core.bin',
	inputByteLength: 4,
	invalidMessage: 'Choose the supported core.',
	decode(bytes) {
		return bytes.length === 4 ? bytes.slice().buffer : null;
	},
};

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

describe('shared core storage', () => {
	it('rejects unavailable storage with an actionable error', async () => {
		const store = createCoreStore(bytesDefinition);
		await expect(store.status(undefined)).rejects.toThrow('Local emulator core storage is unavailable.');
		await expect(store.read(undefined)).rejects.toThrow('Local emulator core storage is unavailable.');
		await expect(store.install(new Blob([new Uint8Array(4)]), undefined)).rejects.toThrow(
			'Local emulator core storage is unavailable.'
		);
		await expect(store.remove(undefined)).rejects.toThrow('Local emulator core storage is unavailable.');
	});

	it('removes an empty file left by a failed first install', async () => {
		const tree = createFakeOpfs({ denyWrite: true });
		const store = createCoreStore(bytesDefinition);
		await expect(store.install(new Blob([new Uint8Array([1, 2, 3, 4])]), tree.storage)).rejects.toThrow(/denied/);
		expect(tree.root.children.get('emulator-cores')?.files.has('core.bin')).toBe(false);
		expect(await store.status(tree.storage)).toBe('missing');
	});

	it('does not remove another surface’s completed import after a failed first write', async () => {
		const tree = createFakeOpfs();
		const directory = tree.seedDir('emulator-cores');
		const other = new Uint8Array([9, 8, 7, 6]);
		const original = directory.handle.getFileHandle.bind(directory.handle);
		vi.spyOn(directory.handle, 'getFileHandle').mockImplementation(async (name, options) => {
			if (name !== 'core.bin') return original(name, options);
			const handle = await original(name, options);
			return {
				...handle,
				async createWritable() {
					return {
						async write() {
							// Another surface commits a complete import before this write fails.
							directory.files.set('core.bin', { bytes: other, lastModified: 200 });
							throw new Error('denied');
						},
						async close() {},
						async abort() {},
					};
				},
			} as unknown as FileSystemFileHandle;
		});
		const store = createCoreStore(bytesDefinition);
		await expect(store.install(new Blob([new Uint8Array([1, 2, 3, 4])]), tree.storage)).rejects.toThrow(/denied/);
		expect(directory.files.get('core.bin')?.bytes).toEqual(other);
		expect(await store.status(tree.storage)).toBe('installed');
		expect(new Uint8Array((await store.read(tree.storage)) as ArrayBuffer)).toEqual(other);
	});

	it('keeps a previous installation when a replacement or quota failure occurs', async () => {
		const tree = createFakeOpfs();
		const directory = tree.seedDir('emulator-cores', { 'core.bin': Uint8Array.of(1, 1, 1, 1) });
		const original = directory.handle.getFileHandle.bind(directory.handle);
		vi.spyOn(directory.handle, 'getFileHandle').mockImplementation(async (name, options) => {
			if (name !== 'core.bin') return original(name, options);
			const handle = await original(name, options);
			return {
				...handle,
				async createWritable() {
					return {
						async write() {
							throw new DOMException('Storage full', 'QuotaExceededError');
						},
						async close() {},
						async abort() {},
					};
				},
			} as unknown as FileSystemFileHandle;
		});
		const store = createCoreStore(bytesDefinition);
		await expect(store.install(new Blob([new Uint8Array([2, 2, 2, 2])]), tree.storage)).rejects.toThrow(
			/not enough local storage/
		);
		expect(directory.files.get('core.bin')?.bytes).toEqual(Uint8Array.of(1, 1, 1, 1));
	});

	it('serializes concurrent mutations across surfaces and leaves one complete installation', async () => {
		const tree = createFakeOpfs();
		const directory = tree.seedDir('emulator-cores');
		const releaseFirst = deferred();
		const events: string[] = [];
		const original = directory.handle.getFileHandle.bind(directory.handle);
		vi.spyOn(directory.handle, 'getFileHandle').mockImplementation(async (name, options) => {
			const handle = await original(name, options);
			return {
				...handle,
				async createWritable() {
					const inner = await handle.createWritable();
					let pending: Uint8Array | null = null;
					return {
						async write(data: Uint8Array) {
							const value = data[0];
							events.push(`write-start:${value}`);
							if (value === 1) await releaseFirst.promise;
							pending = new Uint8Array(data);
							await inner.write(Uint8Array.from(data));
							events.push(`write-end:${value}`);
						},
						async close() {
							events.push(`close:${pending?.[0]}`);
							await inner.close();
						},
						abort: () => inner.abort(),
					};
				},
			} as unknown as FileSystemFileHandle;
		});
		let lockTail = Promise.resolve();
		const lockNames: string[] = [];
		vi.stubGlobal('navigator', {
			locks: {
				request: (name: string, _options: LockOptions, callback: () => Promise<unknown>) => {
					lockNames.push(name);
					const run = lockTail.then(callback);
					lockTail = run.then(
						() => undefined,
						() => undefined
					);
					return run;
				},
			},
		});
		const store = createCoreStore(bytesDefinition);
		const first = store.install(new Blob([new Uint8Array([1, 2, 3, 4])]), tree.storage);
		await vi.waitFor(() => expect(events).toContain('write-start:1'));
		const second = store.install(new Blob([new Uint8Array([2, 3, 4, 5])]), tree.storage);
		await vi.waitFor(() => expect(lockNames).toHaveLength(2));
		expect(events).toEqual(['write-start:1']);
		releaseFirst.resolve();
		await Promise.all([first, second]);
		expect(lockNames).toEqual(['orcade.core.core.bin', 'orcade.core.core.bin']);
		expect(events.indexOf('write-end:1')).toBeLessThan(events.indexOf('write-start:2'));
		expect(directory.files.get('core.bin')?.bytes).toEqual(Uint8Array.of(2, 3, 4, 5));
	});

	it('removes only the selected core record', async () => {
		const tree = createFakeOpfs();
		const directory = tree.seedDir('emulator-cores', {
			'first.bin': new Uint8Array([1]),
			'second.bin': new Uint8Array([2]),
		});
		const store = createCoreStore({ ...bytesDefinition, fileName: 'first.bin', inputByteLength: 1 });
		await store.remove(tree.storage);
		expect(directory.files.has('first.bin')).toBe(false);
		expect(directory.files.get('second.bin')?.bytes).toEqual(new Uint8Array([2]));
	});
});

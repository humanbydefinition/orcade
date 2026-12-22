import { writeOpfsFile, type StorageLike } from '../saves/opfs';
import { sha256Hex } from '../shared/hash';

/** Local installation state for one emulator core. */
export type CoreStatus = 'missing' | 'installed' | 'invalid';

/** Verification definition for a core stored in the shared profile core directory. */
export type CoreStoreDefinition<T> = {
	fileName: string;
	/** Exact input size accepted by fixed-size releases; rejected before reading. */
	inputByteLength?: number;
	/** User-facing error for a rejected input when {@link decode} returns null. */
	invalidMessage?: string;
	/** Verify and normalize stored bytes. Throw for a specific validation message. */
	decode(bytes: Uint8Array): Promise<T | null> | T | null;
};

/** Typed operations for one core in shared OPFS profile storage. */
export type CoreStore<T> = {
	status(storage?: StorageLike): Promise<CoreStatus>;
	install(file: Blob, storage?: StorageLike): Promise<T>;
	read(storage?: StorageLike): Promise<T | null | false>;
	remove(storage?: StorageLike): Promise<void>;
};

const coreDirectoryName = 'emulator-cores';
const localQueues = new Map<string, Promise<void>>();

type CoreLockManager = {
	request(name: string, options: LockOptions, callback: () => unknown): Promise<unknown>;
};

function coreLocks(): CoreLockManager | null {
	if (typeof navigator === 'undefined') return null;
	const locks = (navigator as unknown as { locks?: Partial<CoreLockManager> }).locks;
	return typeof locks?.request === 'function' ? (locks as CoreLockManager) : null;
}

async function withCoreLock<T>(name: string, operation: () => Promise<T>): Promise<T> {
	const locks = coreLocks();
	if (locks) {
		return locks.request(name, { mode: 'exclusive' }, operation) as Promise<T>;
	}
	const previous = (localQueues.get(name) ?? Promise.resolve()).catch(() => {});
	let release!: () => void;
	const blocker = new Promise<void>((resolve) => {
		release = resolve;
	});
	const tail = previous.then(() => blocker);
	localQueues.set(name, tail);
	await previous;
	try {
		return await operation();
	} finally {
		release();
		if (localQueues.get(name) === tail) localQueues.delete(name);
	}
}

function notFound(error: unknown): boolean {
	return error instanceof DOMException && error.name === 'NotFoundError';
}

function quotaError(error: unknown): Error {
	if (error instanceof Error && error.name === 'QuotaExceededError') {
		return new Error('There is not enough local storage to save this core. Free some space and try again.', {
			cause: error,
		});
	}
	return error instanceof Error ? error : new Error(String(error));
}

async function coreDirectory(storage: StorageLike | undefined, create: boolean): Promise<FileSystemDirectoryHandle> {
	if (!storage?.getDirectory) throw new Error('Local emulator core storage is unavailable.');
	const root = await storage.getDirectory();
	return root.getDirectoryHandle(coreDirectoryName, { create });
}

async function installedFile(
	fileName: string,
	storage: StorageLike | undefined
): Promise<{ directory: FileSystemDirectoryHandle; file: File } | null> {
	try {
		const directory = await coreDirectory(storage, false);
		const file = await (await directory.getFileHandle(fileName)).getFile();
		return { directory, file };
	} catch (error) {
		if (notFound(error)) return null;
		throw error;
	}
}

async function fileExists(directory: FileSystemDirectoryHandle, name: string): Promise<boolean> {
	try {
		await directory.getFileHandle(name);
		return true;
	} catch (error) {
		if (notFound(error)) return false;
		throw error;
	}
}

async function removeEmptyNewFile(directory: FileSystemDirectoryHandle, name: string): Promise<void> {
	try {
		const file = await (await directory.getFileHandle(name)).getFile();
		// Never remove a non-empty file written by another surface.
		if (file.size === 0) await directory.removeEntry(name);
	} catch {
		/* A failed first write may not have created an entry at all. */
	}
}

/**
 * Create verified, serialized local storage operations for one emulator core.
 *
 * @param definition File name, size guards, and verification boundary for the core.
 * @returns Operations for the specified core.
 */
export function createCoreStore<T>(definition: CoreStoreDefinition<T>): CoreStore<T> {
	const { fileName, inputByteLength, invalidMessage } = definition;

	async function readCandidate(file: Blob): Promise<{ bytes: Uint8Array; decoded: T }> {
		if (inputByteLength !== undefined && file.size !== inputByteLength) {
			throw new Error(invalidMessage ?? `Choose ${fileName}.`);
		}
		const bytes = new Uint8Array(await file.arrayBuffer());
		const decoded = await definition.decode(bytes);
		if (decoded === null || decoded === undefined) {
			throw new Error(invalidMessage ?? `Choose ${fileName}.`);
		}
		return { bytes, decoded };
	}

	async function status(storage: StorageLike | undefined): Promise<CoreStatus> {
		const core = await read(storage);
		return core === null ? 'missing' : core === false ? 'invalid' : 'installed';
	}

	async function read(storage: StorageLike | undefined): Promise<T | null | false> {
		const installed = await installedFile(fileName, storage);
		if (!installed) return null;
		if (inputByteLength !== undefined && installed.file.size !== inputByteLength) return false;
		const decoded = await definition.decode(new Uint8Array(await installed.file.arrayBuffer()));
		return decoded === null || decoded === undefined ? false : decoded;
	}

	async function remove(storage: StorageLike | undefined): Promise<void> {
		await withCoreLock(`orcade.core.${fileName}`, async () => {
			try {
				const directory = await coreDirectory(storage, false);
				await directory.removeEntry(fileName);
			} catch (error) {
				if (!notFound(error)) throw quotaError(error);
			}
		});
	}

	return {
		status: (storage) => status(storage),
		async install(file, storage) {
			const candidate = await readCandidate(file);
			const { bytes, decoded } = candidate;
			await withCoreLock(`orcade.core.${fileName}`, async () => {
				const directory = await coreDirectory(storage, true);
				const previous = await fileExists(directory, fileName);
				try {
					await writeOpfsFile(directory, fileName, bytes);
				} catch (error) {
					if (!previous) await removeEmptyNewFile(directory, fileName);
					throw quotaError(error);
				}
			});
			return decoded;
		},
		read: (storage) => read(storage),
		remove: (storage) => remove(storage),
	};
}

/**
 * Create a definition for an exact fixed-size binary verified by SHA-256.
 *
 * @param release File name, byte length, SHA-256 digest, and invalid-input message.
 * @returns Core store definition returning verified bytes.
 */
export function createVerifiedBytesDefinition(release: {
	fileName: string;
	byteLength: number;
	sha256: string;
	invalidMessage?: string;
}): CoreStoreDefinition<ArrayBuffer> {
	return {
		fileName: release.fileName,
		inputByteLength: release.byteLength,
		invalidMessage: release.invalidMessage,
		async decode(bytes) {
			if (bytes.byteLength !== release.byteLength) return null;
			if ((await sha256Hex(bytes)) !== release.sha256) return null;
			return bytes.slice().buffer as ArrayBuffer;
		},
	};
}

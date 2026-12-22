// Shared OPFS directory navigation, atomic writes, and writability probing.
import { saveEngineDir, type RomSystem } from '../shared/systems';

/** Minimal subset of `StorageManager` needed to open the Origin Private File System root. */
export type StorageLike = Pick<StorageManager, 'getDirectory'>;

/**
 * Read an OPFS file, returning null when it does not exist.
 *
 * @param dir - Directory containing the file.
 * @param name - File name within the directory.
 * @returns File snapshot or null.
 */
export async function readOpfsFile(dir: FileSystemDirectoryHandle, name: string): Promise<File | null> {
	try {
		return await (await dir.getFileHandle(name)).getFile();
	} catch (error) {
		if (error instanceof DOMException && error.name === 'NotFoundError') return null;
		throw error;
	}
}

/**
 * Remove an OPFS file if it exists.
 *
 * @param dir - Directory containing the file.
 * @param name - File name within the directory.
 */
export async function removeOpfsFile(dir: FileSystemDirectoryHandle, name: string): Promise<void> {
	try {
		await dir.removeEntry(name);
	} catch (error) {
		if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
	}
}

/**
 * Write bytes to an OPFS directory entry, aborting the writable stream on failure.
 *
 * @param dir - Destination OPFS directory handle.
 * @param name - File name within the directory.
 * @param bytes - Payload bytes to write.
 */
export async function writeOpfsFile(dir: FileSystemDirectoryHandle, name: string, bytes: Uint8Array): Promise<void> {
	const handle = await dir.getFileHandle(name, { create: true });
	const writable = await handle.createWritable();
	try {
		await writable.write(new Uint8Array(bytes));
		await writable.close();
	} catch (error) {
		await writable.abort().catch(() => {});
		throw error;
	}
}

/**
 * Open (and optionally create) the `<engine>/<namespace>` directory under OPFS.
 *
 * @param storage - Browser storage manager providing OPFS access.
 * @param system - Target emulated ROM system determining the engine subdirectory.
 * @param namespace - Save namespace directory name for the ROM.
 * @param create - Whether to create missing directories along the path.
 * @returns Resolved directory handle, or null when OPFS is unavailable or the directory is missing.
 */
export async function openSaveNamespaceDir(
	storage: StorageLike | undefined,
	system: RomSystem,
	namespace: string,
	create: boolean
): Promise<FileSystemDirectoryHandle | null> {
	if (!storage?.getDirectory) return null;
	try {
		const root = await storage.getDirectory();
		const engineDir = await root.getDirectoryHandle(saveEngineDir(system), { create });
		return await engineDir.getDirectoryHandle(namespace, { create });
	} catch {
		return null;
	}
}

/**
 * Verify that an OPFS directory is writable by creating and deleting a temporary probe file.
 *
 * @param dir - OPFS directory handle to test.
 * @returns True if the probe file could be written and removed; false otherwise.
 */
export async function probeDirectoryWritable(dir: FileSystemDirectoryHandle): Promise<boolean> {
	const name = `.orcade-probe-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
	try {
		await writeOpfsFile(dir, name, new Uint8Array([0]));
		await dir.removeEntry(name);
		return true;
	} catch {
		await dir.removeEntry(name).catch(() => {});
		return false;
	}
}

/**
 * Ensure a ROM's OPFS save namespace directory exists and accepts writes.
 *
 * @param storage - Browser storage manager providing OPFS access.
 * @param system - Target emulated ROM system.
 * @param namespace - Save namespace directory name for the ROM.
 * @returns True if the directory was opened and passed the writability probe; false otherwise.
 */
export async function writableSaveDirectory(
	storage: StorageLike | undefined,
	system: RomSystem,
	namespace: string
): Promise<boolean> {
	const dir = await openSaveNamespaceDir(storage, system, namespace, true);
	return dir ? probeDirectoryWritable(dir) : false;
}

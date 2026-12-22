import type { StorageLike } from '../../saves/opfs';
import { createCoreStore, createVerifiedBytesDefinition } from '../core-store';
import { MGBA_CORE_RELEASE } from './core-release';

const { fileName, version, byteLength, sha256 } = MGBA_CORE_RELEASE;
const coreStore = createCoreStore(
	createVerifiedBytesDefinition({
		fileName,
		byteLength,
		sha256,
		invalidMessage: `Unsupported core file. Choose ${fileName} from mGBA WASM ${version}.`,
	})
);

/**
 * Check whether this profile has the supported mGBA build.
 *
 * @param storage Browser storage used for the local core.
 * @returns Whether the core is missing, installed, or incompatible.
 */
export async function getMgbaCoreStatus(
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<'missing' | 'installed' | 'invalid'> {
	return coreStore.status(storage);
}

/**
 * Verify the selected core before storing it separately from game saves.
 *
 * @param file The mGBA WebAssembly file selected by the user.
 * @param storage Browser storage used for the local core.
 */
export async function importMgbaCore(
	file: Blob,
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<void> {
	await coreStore.install(file, storage);
}

/**
 * Read and verify the core for a new Game Boy session.
 *
 * @param storage Browser storage used for the local core.
 * @returns Exact WASM bytes accepted by the current loader.
 */
export async function readMgbaCore(
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<ArrayBuffer> {
	const bytes = await coreStore.read(storage);
	const instruction = 'Open Settings → Emulator cores to import it, then press Play.';
	if (bytes === null) throw new Error(`The mGBA core is required to play this game. ${instruction}`);
	if (!bytes) throw new Error(`The installed mGBA core is incompatible. ${instruction}`);
	return bytes;
}

/**
 * Remove the core copy from this profile.
 *
 * @param storage Browser storage used for the local core.
 */
export async function removeMgbaCore(storage: StorageLike | undefined = globalThis.navigator?.storage): Promise<void> {
	await coreStore.remove(storage);
}

import type { StorageLike } from '../../saves/opfs';
import { createCoreStore, createVerifiedBytesDefinition } from '../core-store';
import { MELONDS_CORE_RELEASE } from './core-release';

const { fileName, version, byteLength, sha256 } = MELONDS_CORE_RELEASE;
const coreStore = createCoreStore(
	createVerifiedBytesDefinition({
		fileName,
		byteLength,
		sha256,
		invalidMessage: `Unsupported core file. Choose ${fileName} from the pinned DS Anywhere build (${version}).`,
	})
);

/**
 * Check whether this profile has the supported melonDS build.
 *
 * @param storage Browser storage used for the local core.
 * @returns Whether the core is missing, installed, or incompatible.
 */
export async function getMelonDsCoreStatus(
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<'missing' | 'installed' | 'invalid'> {
	return coreStore.status(storage);
}

/**
 * Verify the selected core before storing it separately from game saves.
 *
 * @param file The melonDS WebAssembly file selected by the user.
 * @param storage Browser storage used for the local core.
 */
export async function importMelonDsCore(
	file: Blob,
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<void> {
	await coreStore.install(file, storage);
}

/**
 * Read and verify the core for a new Nintendo DS session or battery validation.
 *
 * @param storage Browser storage used for the local core.
 * @returns Exact WASM bytes accepted by the current loader.
 */
export async function readMelonDsCore(
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<ArrayBuffer> {
	const bytes = await coreStore.read(storage);
	const instruction = 'Open Settings → Emulator cores to import it, then press Play.';
	if (bytes === null) throw new Error(`The melonDS core is required to play Nintendo DS games. ${instruction}`);
	if (!bytes) throw new Error(`The installed melonDS core is incompatible. ${instruction}`);
	return bytes;
}

/**
 * Remove the core copy from this profile.
 *
 * @param storage Browser storage used for the local core.
 */
export async function removeMelonDsCore(
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<void> {
	await coreStore.remove(storage);
}

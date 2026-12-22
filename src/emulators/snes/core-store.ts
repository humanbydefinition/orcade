import type { StorageLike } from '../../saves/opfs';
import { createCoreStore, createVerifiedBytesDefinition } from '../core-store';
import { SNES_CORE_RELEASE } from './core-release';

const { fileName, byteLength, sha256 } = SNES_CORE_RELEASE;
const coreStore = createCoreStore(
	createVerifiedBytesDefinition({
		fileName,
		byteLength,
		sha256,
		invalidMessage: 'Unsupported core file. Choose the standalone snes9x.wasm built for Orcade.',
	})
);

/**
 * Check whether this profile has the supported Snes9x build.
 *
 * @param storage Browser storage used for the local core.
 * @returns Whether the core is missing, installed, or incompatible.
 */
export async function getSnesCoreStatus(
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<'missing' | 'installed' | 'invalid'> {
	return coreStore.status(storage);
}

/**
 * Verify the selected core before storing it separately from game saves.
 *
 * @param file The standalone Snes9x WebAssembly file selected by the user.
 * @param storage Browser storage used for the local core.
 */
export async function importSnesCore(
	file: Blob,
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<void> {
	await coreStore.install(file, storage);
}

/**
 * Read and verify the core for a new SNES session.
 *
 * @param storage Browser storage used for the local core.
 * @returns Verified WebAssembly bytes accepted by the current loader.
 */
export async function readSnesCore(
	storage: StorageLike | undefined = globalThis.navigator?.storage
): Promise<ArrayBuffer> {
	const bytes = await coreStore.read(storage);
	const instruction = 'Open Settings → Emulator cores to import it, then press Play.';
	if (bytes === null) throw new Error(`The Snes9x core is required to play this game. ${instruction}`);
	if (!bytes) {
		throw new Error(
			'The installed Snes9x core is incompatible. Import the standalone snes9x.wasm in Settings → Emulator cores.'
		);
	}
	return bytes;
}

/**
 * Remove the core copy from this profile.
 *
 * @param storage Browser storage used for the local core.
 */
export async function removeSnesCore(storage: StorageLike | undefined = globalThis.navigator?.storage): Promise<void> {
	await coreStore.remove(storage);
}

// Content-addressed save namespace policy and writability preparation.
import type { RomSystem } from '../shared/systems';
import { writableSaveDirectory, type StorageLike } from './opfs';

/**
 * Build the per-cartridge save namespace addressed by system and full raw-content SHA-1.
 *
 * @param system Console system identifier.
 * @param sha1 40-character hexadecimal SHA-1 hash of the raw cartridge.
 * @returns Lowercase `<system>.<sha1>` save namespace key.
 */
export function saveNamespace(system: RomSystem, sha1: string): string {
	if (!/^[a-f0-9]{40}$/i.test(sha1)) throw new Error('A complete cartridge hash is required.');
	return `${system}.${sha1.toLowerCase()}`;
}

/** Result of preparing a ROM's OPFS save namespace. */
export type PreparedSaveLocation = {
	persist: boolean;
	namespace: string;
};

/**
 * Compute a ROM's content-addressed save namespace and verify whether its OPFS
 * save directory is writable.
 *
 * @param args - ROM hash, target console system, and optional storage implementation override.
 * @returns Whether persistent storage is writable and the resolved save namespace.
 */
export async function prepareRomSaveLocation(args: {
	sha1: string;
	system: RomSystem;
	storage?: StorageLike;
}): Promise<PreparedSaveLocation> {
	const namespace = saveNamespace(args.system, args.sha1);
	const storage = args.storage ?? (typeof navigator !== 'undefined' ? navigator.storage : undefined);
	const persist = await writableSaveDirectory(storage, args.system, namespace);
	return { persist, namespace };
}

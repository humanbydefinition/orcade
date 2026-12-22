import { dsSaveLockName } from './battery-codec';
import type { BatteryImportRecovery } from './battery-import-journal';
import { removeOpfsFile } from './opfs';
import { AUTO_STATE_FILE, AUTO_THUMBNAIL_FILE } from './slots';

/** NES recovery treats the auto-save state as authoritative and its thumbnail as optional. */
export const nesBatteryRecovery: BatteryImportRecovery = {
	unreadableJournalMessage: 'The NES battery import journal is unreadable.',
	/**
	 * Remove the NES auto-save and attempt to remove its thumbnail.
	 *
	 * @param directory - Locked NES save directory.
	 */
	async clearAutoSave(directory) {
		await removeOpfsFile(directory, AUTO_STATE_FILE);
		await removeOpfsFile(directory, AUTO_THUMBNAIL_FILE).catch((error: unknown) => {
			console.warn('NES auto-save thumbnail could not be removed.', error);
		});
	},
};

/**
 * Run a library save operation under the same lock as a live NES session.
 *
 * @param namespace - NES cartridge save namespace.
 * @param operation - Operation that requires exclusive access to its save files.
 * @returns Result of the save operation.
 */
export async function withNesSaveLock<T>(namespace: string, operation: () => Promise<T>): Promise<T> {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
	if (!locks) throw new Error('NES save locking is unavailable.');
	return locks.request(dsSaveLockName(namespace), { ifAvailable: true }, (lock) => {
		if (!lock) throw new Error('NES saves are still in use in another view.');
		return operation();
	});
}

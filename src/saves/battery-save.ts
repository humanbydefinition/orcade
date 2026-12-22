// Direct OPFS battery-save read/write for games that are not currently
// running in a core. Portable validation and naming live in battery-codec.ts.
import { saveNamespace } from './namespace';
import { validateBatterySaveBytes, type StoredBatterySave } from './battery-codec';
import {
	BATTERY_FILE,
	BatteryImportCleanupError,
	recoverBatteryImport,
	replaceBatteryWithJournal,
} from './battery-import-journal';
import { nesBatteryRecovery, withNesSaveLock } from './nes-battery-import';
import { openSaveNamespaceDir, readOpfsFile, writeOpfsFile, type StorageLike } from './opfs';
import { AUTO_SLOT, slotStateFileName, slotThumbnailFileName } from './slots';
import type { RomSystem } from '../shared/systems';

export {
	batterySaveExtension,
	batterySaveSizeLimit,
	decodeBatterySave,
	dsSaveLockName,
	exportBatteryFileName,
	formatBatterySize,
	MAX_BATTERY_SAVE_BYTES,
	validateBatterySaveBytes,
} from './battery-codec';
export type { StoredBatterySave } from './battery-codec';

const AUTO_SLOT_FILES = [slotStateFileName(AUTO_SLOT), slotThumbnailFileName(AUTO_SLOT), `slot_${AUTO_SLOT}.lock`];

/**
 * Read a cartridge's stored `sram.bin` from OPFS without booting its core.
 *
 * @param storage - Browser storage manager providing OPFS access.
 * @param system - Target emulated ROM system.
 * @param sha1 - ROM SHA-1 hash used to locate the save namespace.
 * @returns Stored battery-save bytes and timestamp, or null when missing or empty.
 */
export async function readStoredBatterySave(
	storage: StorageLike | undefined,
	system: RomSystem,
	sha1: string
): Promise<StoredBatterySave | null> {
	const namespace = saveNamespace(system, sha1);
	if (system === 'nes') {
		return withNesSaveLock(namespace, async () => {
			const dir = await openSaveNamespaceDir(storage, system, namespace, false);
			if (!dir) return null;
			await recoverBatteryImport(dir, nesBatteryRecovery);
			return readBatterySave(dir);
		});
	}
	const dir = await openSaveNamespaceDir(storage, system, namespace, false);
	if (!dir) return null;
	return readBatterySave(dir).catch(() => null);
}

async function readBatterySave(dir: FileSystemDirectoryHandle): Promise<StoredBatterySave | null> {
	const file = await readOpfsFile(dir, BATTERY_FILE);
	if (!file?.size) return null;
	return { bytes: new Uint8Array(await file.arrayBuffer()), savedAt: file.lastModified || null };
}

/**
 * Write a cartridge's `sram.bin` directly into OPFS and remove any stale
 * auto-save state (slot 9) so the next boot reads the imported SRAM cleanly.
 *
 * @param storage - Browser storage manager providing OPFS access.
 * @param system - Target emulated ROM system (Nintendo DS uses its cartridge-aware import path).
 * @param sha1 - ROM SHA-1 hash used to locate the save namespace.
 * @param bytes - Raw battery-save bytes to validate and store.
 * @returns Promise that resolves after the save is stored and the auto-save is cleared.
 */
export async function writeStoredBatterySave(
	storage: StorageLike | undefined,
	system: RomSystem,
	sha1: string,
	bytes: Uint8Array
): Promise<void> {
	const valid = validateBatterySaveBytes(bytes, system);
	const namespace = saveNamespace(system, sha1);
	if (system === 'nds') {
		throw new Error('Nintendo DS battery imports require the ROM to check the save size.');
	}
	if (system === 'nes') {
		return withNesSaveLock(namespace, async () => {
			const dir = await openSaveNamespaceDir(storage, system, namespace, true);
			if (!dir) throw new Error('Local save storage is unavailable.');
			try {
				await replaceBatteryWithJournal(dir, valid, null, nesBatteryRecovery);
			} catch (error) {
				if (error instanceof BatteryImportCleanupError) {
					throw new Error('Battery save imported. Open the game to finish save recovery.', { cause: error });
				}
				throw error;
			}
		});
	}
	await replaceStoredBatterySave(storage, system, namespace, valid);
}

async function replaceStoredBatterySave(
	storage: StorageLike | undefined,
	system: RomSystem,
	namespace: string,
	valid: Uint8Array
): Promise<void> {
	const dir = await openSaveNamespaceDir(storage, system, namespace, true);
	if (!dir) {
		throw new Error('Local save storage is unavailable.');
	}
	await writeOpfsFile(dir, BATTERY_FILE, valid);
	for (const name of AUTO_SLOT_FILES) {
		await dir.removeEntry(name).catch(() => {});
	}
}

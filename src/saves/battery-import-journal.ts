import { messageOf } from '../shared/message';
import { readOpfsFile, removeOpfsFile, writeOpfsFile } from './opfs';

/** Battery-save file shared by the library and core adapters. */
export const BATTERY_FILE = 'sram.bin';
const JOURNAL_FILE = '.orcade-battery-import-v1';
const PRIOR_ABSENT = 1;
const PRIOR_BYTES = 2;
const COMMITTED = 3;

/** Cartridge-specific cleanup and error reporting for journal recovery. */
export type BatteryImportRecovery = {
	clearAutoSave: (directory: FileSystemDirectoryHandle) => Promise<void>;
	unreadableJournalMessage: string;
};

/** The replacement is durable, but a later open must finish cleanup. */
export class BatteryImportCleanupError extends Error {
	constructor(error: unknown) {
		super(messageOf(error), { cause: error });
	}
}

/**
 * Recover a cartridge import while holding its exclusive save lock. A pending
 * import restores the old SRAM. A committed import removes the stale auto-save.
 *
 * @param directory - Locked cartridge save directory.
 * @param recovery - Cartridge cleanup policy.
 */
export async function recoverBatteryImport(
	directory: FileSystemDirectoryHandle,
	recovery: BatteryImportRecovery
): Promise<void> {
	const file = await readOpfsFile(directory, JOURNAL_FILE);
	if (!file) return;
	const journal = new Uint8Array(await file.arrayBuffer());
	if (journal[0] === PRIOR_BYTES) {
		await writeOpfsFile(directory, BATTERY_FILE, journal.subarray(1));
	} else if (journal[0] === PRIOR_ABSENT && journal.length === 1) {
		await removeOpfsFile(directory, BATTERY_FILE);
	} else if (journal[0] === COMMITTED && journal.length === 1) {
		await recovery.clearAutoSave(directory);
	} else if (journal.length !== 0) {
		throw new Error(recovery.unreadableJournalMessage);
	}
	// A newly created journal may be empty if its first write never closed.
	// Remove it last so an interruption during recovery can retry the same work.
	await removeOpfsFile(directory, JOURNAL_FILE);
}

/**
 * Replace SRAM while holding the save lock. Keep the prior auto-save until
 * the replacement is committed. A failed rollback leaves the journal for recovery.
 *
 * @param directory - Locked cartridge save directory.
 * @param payload - Incoming SRAM.
 * @param apply - Install SRAM in a live core, or null for a stopped game.
 * @param recovery - Cartridge cleanup policy.
 */
export async function replaceBatteryWithJournal(
	directory: FileSystemDirectoryHandle,
	payload: Uint8Array,
	apply: (() => Promise<void>) | null,
	recovery: BatteryImportRecovery
): Promise<void> {
	await recoverBatteryImport(directory, recovery);
	const previous = await readOpfsFile(directory, BATTERY_FILE);
	const backup = new Uint8Array(1 + (previous?.size ?? 0));
	backup[0] = previous ? PRIOR_BYTES : PRIOR_ABSENT;
	if (previous) backup.set(new Uint8Array(await previous.arrayBuffer()), 1);
	await writeOpfsFile(directory, JOURNAL_FILE, backup);
	try {
		await writeOpfsFile(directory, BATTERY_FILE, payload);
		await apply?.();
		await writeOpfsFile(directory, JOURNAL_FILE, Uint8Array.of(COMMITTED));
	} catch (error) {
		try {
			await recoverBatteryImport(directory, recovery);
		} catch (recoveryError) {
			throw new AggregateError(
				[error, recoveryError],
				`${messageOf(error)} The previous save files could not be fully restored.`,
				{ cause: recoveryError }
			);
		}
		throw error;
	}
	try {
		await recoverBatteryImport(directory, recovery);
	} catch (error) {
		throw new BatteryImportCleanupError(error);
	}
}

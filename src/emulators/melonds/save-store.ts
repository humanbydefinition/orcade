// Nintendo DS OPFS save store: Web Lock ownership, directory access, slot
// files, and transactional battery import with rollback of prior files.
import { dsSaveLockName } from '../../saves/battery-save';
import {
	BATTERY_FILE,
	recoverBatteryImport,
	replaceBatteryWithJournal,
	type BatteryImportRecovery,
} from '../../saves/battery-import-journal';
import { openSaveNamespaceDir, readOpfsFile, removeOpfsFile, writeOpfsFile, type StorageLike } from '../../saves/opfs';
import {
	AUTO_SLOT,
	AUTO_STATE_FILE,
	AUTO_THUMBNAIL_FILE,
	slotStateFileName,
	slotThumbnailFileName,
} from '../../saves/slots';

const batteryRecovery: BatteryImportRecovery = {
	unreadableJournalMessage: 'The Nintendo DS battery import journal is unreadable.',
	async clearAutoSave(directory) {
		await removeOpfsFile(directory, AUTO_STATE_FILE);
		await removeOpfsFile(directory, AUTO_THUMBNAIL_FILE);
	},
};

/** Minimal Web Locks surface used to hold the DS save namespace lock. */
export type SaveLockManager = {
	request(
		name: string,
		options: LockOptions,
		callback: (lock: Lock | null) => void | Promise<void>
	): Promise<unknown>;
};

/** Configuration for {@link MelonDsSaveStore}. */
export type MelonDsSaveStoreOptions = {
	namespace: string;
	storage?: StorageLike;
	locks?: SaveLockManager | null;
	persist?: boolean;
};

/** Result of reading a stored slot's files. */
export type StoredSlotFiles = {
	state: File;
	thumbnail: File | null;
};

/** OPFS persistence for one Nintendo DS ROM save namespace. */
export class MelonDsSaveStore {
	private directory: FileSystemDirectoryHandle | null = null;
	private releaseSaveLock: (() => void) | null = null;
	private readonly storage: StorageLike | undefined;
	private readonly locks: SaveLockManager | null;

	constructor(private readonly options: MelonDsSaveStoreOptions) {
		this.storage =
			options.storage ??
			(typeof navigator !== 'undefined' ? (navigator.storage as StorageLike | undefined) : undefined);
		this.locks =
			options.locks !== undefined
				? options.locks
				: typeof navigator !== 'undefined' && navigator.locks
					? navigator.locks
					: null;
	}

	/** Active namespace directory, or null when not opened/persistent. */
	get directoryHandle(): FileSystemDirectoryHandle | null {
		return this.directory;
	}

	/** Whether the save lock is currently held by this store. */
	get hasLock(): boolean {
		return this.releaseSaveLock !== null;
	}

	private acquireSaveLock(): Promise<void> {
		if (!this.locks) return Promise.reject(new Error('Nintendo DS save locking is unavailable.'));
		return new Promise((resolve, reject) => {
			void this.locks!.request(dsSaveLockName(this.options.namespace), { ifAvailable: true }, async (lock) => {
				if (!lock) throw new Error('Nintendo DS saves are still in use in another view.');
				await new Promise<void>((release) => {
					this.releaseSaveLock = release;
					resolve();
				});
			}).catch(reject);
		});
	}

	/**
	 * Acquire the save lock (when persistent) and open the OPFS namespace directory.
	 * Recover any interrupted import before exposing saves. Release the lock if opening or recovery fails.
	 */
	async open(): Promise<void> {
		if (!this.options.persist) return;
		await this.acquireSaveLock();
		try {
			const directory = await openSaveNamespaceDir(this.storage, 'nds', this.options.namespace, true);
			if (!directory) throw new Error('Nintendo DS save storage is unavailable.');
			this.directory = directory;
			await recoverBatteryImport(directory, batteryRecovery);
		} catch (error) {
			this.releaseLock();
			throw error;
		}
	}

	/** Release the save lock if this store holds it. */
	releaseLock(): void {
		const release = this.releaseSaveLock;
		this.releaseSaveLock = null;
		this.directory = null;
		release?.();
	}

	/**
	 * Read a file from the namespace directory, returning null when absent.
	 *
	 * @param name File name within the save namespace.
	 * @returns File handle contents, or null when missing or non-persistent.
	 */
	async readFile(name: string): Promise<File | null> {
		return this.directory ? readOpfsFile(this.directory, name) : null;
	}

	/**
	 * Remove a file if it exists.
	 *
	 * @param name File name within the save namespace.
	 */
	async removeFile(name: string): Promise<void> {
		if (this.directory) await removeOpfsFile(this.directory, name);
	}

	/**
	 * Read the stored cartridge SRAM bytes.
	 *
	 * @returns SRAM bytes and last-modified time, or null when no battery file exists.
	 */
	async readBattery(): Promise<{ bytes: Uint8Array; savedAt: number | null } | null> {
		const file = await this.readFile(BATTERY_FILE);
		if (!file) return null;
		return { bytes: new Uint8Array(await file.arrayBuffer()), savedAt: file.lastModified ?? null };
	}

	/**
	 * Write cartridge SRAM bytes to the namespace.
	 *
	 * @param bytes Battery-save payload.
	 */
	async writeBattery(bytes: Uint8Array): Promise<void> {
		if (this.directory) await writeOpfsFile(this.directory, BATTERY_FILE, bytes);
	}

	/**
	 * Write an authoritative save-state file for a slot.
	 *
	 * @param slot Save-state slot index.
	 * @param bytes State payload including the Orcade header.
	 */
	async writeSlotState(slot: number, bytes: Uint8Array): Promise<void> {
		const directory = this.directory;
		if (!directory) return;
		const name = slotStateFileName(slot);
		const previous = await this.readFile(name);
		try {
			await writeOpfsFile(directory, name, bytes);
		} catch (error) {
			// Aborting the stream does not remove a file created by getFileHandle.
			if (!previous) await this.removeFile(name).catch(() => {});
			throw error;
		}
	}

	/**
	 * Write or remove a slot thumbnail as replaceable metadata.
	 *
	 * @param slot Save-state slot index.
	 * @param thumbnail PNG thumbnail, or null to remove any existing thumbnail.
	 */
	async writeSlotThumbnail(slot: number, thumbnail: Blob | null): Promise<void> {
		if (!this.directory) return;
		const png = slotThumbnailFileName(slot);
		if (thumbnail) await writeOpfsFile(this.directory, png, new Uint8Array(await thumbnail.arrayBuffer()));
		else await this.removeFile(png);
	}

	/**
	 * Remove a slot thumbnail file if present.
	 *
	 * @param slot Save-state slot index.
	 */
	async removeSlotThumbnail(slot: number): Promise<void> {
		await this.removeFile(slotThumbnailFileName(slot));
	}

	/**
	 * Read a slot's state file and optional thumbnail file.
	 *
	 * @param slot Save-state slot index.
	 * @returns Stored slot files, or null when no state file exists.
	 */
	async readSlot(slot: number): Promise<StoredSlotFiles | null> {
		const state = await this.readFile(slotStateFileName(slot));
		if (!state?.size) return null;
		return { state, thumbnail: await this.readFile(slotThumbnailFileName(slot)) };
	}

	/**
	 * Remove the auto-save state and thumbnail files.
	 */
	async clearAutoSave(): Promise<void> {
		if (this.directory) await batteryRecovery.clearAutoSave(this.directory);
	}

	/**
	 * Replace cartridge SRAM with a journal that survives the frame closing.
	 * Keep the old auto-save until the core accepts the import and the commit marker is written.
	 *
	 * @param payload Incoming SRAM bytes matching the game's capacity.
	 * @param replaceInCore Callback that installs the payload in the running core.
	 * @returns Promise that resolves after replacement and cleanup.
	 */
	async replaceBattery(payload: Uint8Array, replaceInCore: () => Promise<boolean>): Promise<void> {
		const apply = async (): Promise<void> => {
			if (!(await replaceInCore())) throw new Error('The Nintendo DS core refused the battery save.');
		};
		if (!this.directory) return apply();
		await replaceBatteryWithJournal(this.directory, payload, apply, batteryRecovery);
	}
}

export { AUTO_SLOT, AUTO_STATE_FILE, AUTO_THUMBNAIL_FILE };

/**
 * Create one Nintendo DS save store.
 *
 * @param options Namespace, storage, locks, and persistence mode.
 * @returns New save store.
 */
export function createMelonDsSaveStore(options: MelonDsSaveStoreOptions): MelonDsSaveStore {
	return new MelonDsSaveStore(options);
}

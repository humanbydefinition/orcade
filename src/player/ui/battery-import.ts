// Interactive battery-save import flow: decodes and validates SRAM, confirms
// overwrite/restart with the user, and routes to either the running core or
// OPFS fallback storage.
import { decodeBatterySave, writeStoredBatterySave } from '../../saves/battery-save';
import { importStoredDsBatterySave } from '../../emulators/melonds/battery-import';
import type { StorageLike } from '../../saves/opfs';
import { messageOf } from '../../shared/message';
import type { RomSystem } from '../../shared/systems';
import { openConfirm } from '../../ui/dialog';
import { showToast } from '../../ui/toast';

/** Configuration for validating, confirming, and importing a battery save. */
export type BatteryImportOptions = {
	data: ArrayBuffer;
	title: string;
	system: RomSystem;
	contentId: string;
	isActiveSession: () => boolean;
	importActive: (payload: Uint8Array) => Promise<boolean>;
	allowStoredFallback?: boolean;
	/** Load the cartridge bytes when validating an offline Nintendo DS import. */
	loadRom?: () => Promise<ArrayBuffer | null>;
	storage?: StorageLike;
};

/**
 * Validate, confirm, and import a battery save, re-checking whether the session
 * is still active after user confirmation.
 *
 * @param options Import payload, game metadata, and active-session callbacks.
 * @returns Whether the battery save was imported.
 */
export async function confirmAndImportBatterySave(options: BatteryImportOptions): Promise<boolean> {
	let payload: Uint8Array;
	try {
		payload = await decodeBatterySave(options.data, options.system);
	} catch (error) {
		showToast(messageOf(error), { tone: 'error' });
		return false;
	}
	const wasActive = options.isActiveSession();
	const confirmed = await openConfirm({
		title: wasActive ? 'Replace battery save and restart?' : 'Replace battery save?',
		description: wasActive
			? `Overwrites the battery save for “${options.title}”, clears the auto-save state, and restarts the game so the imported save loads cleanly.`
			: `Writes this battery save for “${options.title}” and clears any auto-save state so the game boots with the imported save.`,
		confirmLabel: wasActive ? 'Import & restart' : 'Import',
	});
	if (!confirmed) return false;
	try {
		if (options.isActiveSession()) {
			const imported = await options.importActive(payload);
			if (imported) showToast('Battery save imported.', { tone: 'success' });
			return imported;
		}
		if (!options.allowStoredFallback) return false;
		const storage = options.storage ?? navigator.storage;
		if (options.system === 'nds') {
			await importStoredDsBatterySave({
				rom: (await options.loadRom?.()) ?? null,
				contentId: options.contentId,
				payload,
				storage,
			});
		} else {
			await writeStoredBatterySave(storage, options.system, options.contentId, payload);
		}
		showToast('Battery save imported.', { tone: 'success' });
		return true;
	} catch (error) {
		showToast(messageOf(error), { tone: 'error' });
		return false;
	}
}

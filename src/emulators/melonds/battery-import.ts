import { validateBatterySaveBytes } from '../../saves/battery-codec';
import { saveNamespace } from '../../saves/namespace';
import type { StorageLike } from '../../saves/opfs';
import { sha1Hex } from '../../shared/hash';
import { readMelonDsCore } from './core-store';
import { MelonDsSaveStore } from './save-store';
import { MelonDsWorkerClient } from './worker-client';

/**
 * Validate and store a battery save for a Nintendo DS game without opening a play session.
 *
 * @param options Library ROM bytes to transfer to the worker, content hash, raw save bytes, and optional storage.
 */
export async function importStoredDsBatterySave(options: {
	rom: ArrayBuffer | null;
	contentId: string;
	payload: Uint8Array;
	storage?: StorageLike;
}): Promise<void> {
	const { rom, contentId, storage } = options;
	// Verify the local core before opening the save store or spawning the temporary worker.
	const core = await readMelonDsCore(storage);
	if (!rom || (await sha1Hex(rom)) !== contentId.toLowerCase()) {
		throw new Error('Orcade needs the original ROM to check this Nintendo DS save. Add the ROM again and retry.');
	}
	const namespace = saveNamespace('nds', contentId);
	const payload = validateBatterySaveBytes(options.payload, 'nds');
	const client = new MelonDsWorkerClient();
	try {
		// Boot without SRAM or a playback message. The core can report the cartridge's
		// capacity without advancing frames or reading the user's current save.
		const capacity = await client.boot({ core, rom, battery: null });
		if (!capacity) throw new Error('This Nintendo DS cartridge has no supported battery save.');
		if (payload.length !== capacity) throw new Error('The save size does not match this Nintendo DS game.');
	} finally {
		client.terminate();
	}

	const store = new MelonDsSaveStore({ namespace, storage, persist: true });
	await store.open();
	try {
		// The temporary core already validated the payload size.
		await store.replaceBattery(payload, async () => true);
	} finally {
		store.releaseLock();
	}
}

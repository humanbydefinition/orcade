// Save, save-state, battery-save, and screenshot operations for one engine.
// These helpers stay free of UI and host state; SessionController maps their
// results and thrown errors to its emitted session view.
import type { GameEngine } from '../emulators/engine';
import { exportBatteryFileName, validateBatterySaveBytes } from '../saves/battery-save';
import { checkSnesSnapshot, exportStateFileName, unwrapSaveState } from '../saves/state-transfer';
import { sanitizeFileName } from '../shared/file-name';
import type { RomSystem } from '../shared/systems';

/** Downloadable file payload produced by an export or capture operation. */
export type DownloadPayload = {
	bytes: Uint8Array;
	fileName: string;
};

/**
 * Save the running engine state into a slot.
 *
 * @param engine Active game engine.
 * @param slot Target save-state slot.
 */
export async function saveSlot(engine: GameEngine, slot: number): Promise<void> {
	await engine.save(slot);
}

/**
 * Load a slot into the running engine, throwing when the slot is unavailable.
 *
 * @param engine Active game engine.
 * @param slot Source save-state slot.
 */
export async function loadSlot(engine: GameEngine, slot: number): Promise<void> {
	if (!(await engine.load(slot))) throw new Error('The saved state could not be loaded.');
}

/**
 * Delete a stored save state from a slot.
 *
 * @param engine Active game engine.
 * @param slot Save-state slot index to delete.
 */
export async function removeSlot(engine: GameEngine, slot: number): Promise<void> {
	await engine.remove(slot);
}

/**
 * Export raw core state bytes with a RetroArch-style file name.
 *
 * @param engine Active game engine.
 * @param slot Save-state slot to export.
 * @param displayName Game display name used for the file name stem.
 * @returns Download payload, or null when the slot is empty or unavailable.
 */
export async function exportStateFile(
	engine: GameEngine,
	slot: number,
	displayName: string
): Promise<DownloadPayload | null> {
	const bytes = await engine.exportState(slot);
	if (!bytes?.length) return null;
	const stem = displayName.replace(/\.[^.]+$/, '');
	return { bytes, fileName: exportStateFileName(stem, slot) };
}

/**
 * Convert and validate an imported save-state file before asking the engine to
 * load it into a slot.
 *
 * @param engine Active game engine.
 * @param slot Destination slot.
 * @param fileBytes Raw uploaded state file bytes.
 * @param system Target console system for container-specific validation.
 * @returns Whether the core accepted the state.
 */
export async function importStateFile(
	engine: GameEngine,
	slot: number,
	fileBytes: Uint8Array,
	system: RomSystem
): Promise<boolean> {
	const payload = (await unwrapSaveState(fileBytes)).payload;
	if (system === 'snes') checkSnesSnapshot(payload);
	return engine.importState(slot, payload);
}

/**
 * Export current battery-save bytes with a system-appropriate file name.
 *
 * @param engine Active game engine.
 * @param displayName Game display name used for the file name stem.
 * @param system Target console system selecting the file extension.
 * @returns Download payload, or null when no battery save exists.
 */
export async function exportBatteryFile(
	engine: GameEngine,
	displayName: string,
	system: RomSystem
): Promise<DownloadPayload | null> {
	const bytes = (await engine.exportBatterySave?.()) ?? null;
	if (!bytes?.length) return null;
	const stem = displayName.replace(/\.[^.]+$/, '');
	return { bytes, fileName: exportBatteryFileName(stem, system) };
}

/**
 * Validate an imported battery save and pass it to the engine's import path.
 *
 * @param engine Active game engine.
 * @param fileBytes Raw uploaded battery-save bytes.
 * @param system Target console system for size limits and validation.
 */
export async function importBatteryFile(engine: GameEngine, fileBytes: Uint8Array, system: RomSystem): Promise<void> {
	const payload = validateBatterySaveBytes(fileBytes, system);
	if (!engine.importBatterySave) {
		throw new Error('Battery save import is not supported by this core.');
	}
	await engine.importBatterySave(payload);
}

/**
 * Capture the filtered or raw current frame as a timestamped PNG download.
 * Falls back to the raw canvas screenshot when no filtered capture is available.
 *
 * @param engine Active game engine.
 * @param displayName Game display name used for the file name stem.
 * @param displayFilter Active filter setting ID, or undefined when unfiltered.
 * @param now Clock used for the timestamp; injectable for tests.
 * @returns PNG download payload, or null when no frame is available.
 */
export async function captureScreenshotFile(
	engine: GameEngine,
	displayName: string,
	displayFilter: string | undefined,
	now: Date = new Date()
): Promise<DownloadPayload | null> {
	const filtered = displayFilter && displayFilter !== 'off' ? await engine.captureFiltered?.() : null;
	const blob = filtered ?? (await engine.screenshot());
	if (!blob) return null;
	const bytes = new Uint8Array(await blob.arrayBuffer());
	const stem = sanitizeFileName(displayName.replace(/\.[^.]+$/, ''), 'cartridge');
	const pad = (value: number): string => String(value).padStart(2, '0');
	const stamp =
		`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
		`${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
	return { bytes, fileName: `${stem} — ${stamp}.png` };
}

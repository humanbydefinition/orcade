// Portable cartridge battery-save (.sav / .srm) codec: size limits,
// validation, RZIP decoding, download naming, and DS save lock naming.
import { sanitizeFileName } from '../shared/file-name';
import type { RomSystem } from '../shared/systems';
import { isSaveStateBytes } from './state-transfer';
import { decodeRzip, hasRzipHeader } from './rzip';

/** Battery-save payload and last-modified timestamp read from storage. */
export type StoredBatterySave = {
	bytes: Uint8Array;
	savedAt: number | null;
};

/** Maximum accepted battery-save file size (1 MiB; real GB/GBA/SNES carts are <= 256 KB). */
export const MAX_BATTERY_SAVE_BYTES = 1024 * 1024;

const MAX_DS_SAVE_BYTES = 8 * 1024 * 1024;

/**
 * Return the maximum battery-save byte size for a system.
 *
 * @param system Optional target system; Nintendo DS allows a larger save.
 * @returns Maximum accepted byte count.
 */
export function batterySaveSizeLimit(system?: RomSystem): number {
	return system === 'nds' ? MAX_DS_SAVE_BYTES : MAX_BATTERY_SAVE_BYTES;
}

/**
 * Read a selected battery save after checking its file size.
 *
 * @param file Selected battery-save file.
 * @param system Target system, or omit when the selection is not yet known.
 * @returns Raw file bytes for format validation and decoding.
 */
export async function readBatterySaveFile(file: Blob, system?: RomSystem): Promise<ArrayBuffer> {
	// Allow room for RetroArch's chunk headers and compressed blocks.
	if (file.size > 2 * batterySaveSizeLimit(system ?? 'nds')) {
		throw new Error('The battery save file is too large.');
	}
	return file.arrayBuffer();
}

/**
 * Build the Web Locks API lock name for exclusive access to a Nintendo DS save namespace.
 *
 * @param namespace - Save namespace identifier for the ROM.
 * @returns Lock resource name scoped to the namespace.
 */
export function dsSaveLockName(namespace: string): string {
	return `orcade.save.${namespace}`;
}

/**
 * Return the community-standard default file extension for a system's battery save.
 *
 * @param system - Target emulated ROM system.
 * @returns `'.srm'` for SNES and NES, or `'.sav'` for handheld systems.
 */
export function batterySaveExtension(system: RomSystem): '.sav' | '.srm' {
	return system === 'snes' || system === 'nes' ? '.srm' : '.sav';
}

/**
 * Build a sanitized download file name for an exported battery save.
 *
 * @param stem - Base ROM name without extension.
 * @param system - Target emulated ROM system.
 * @returns Sanitized file name with the system's battery-save extension.
 */
export function exportBatteryFileName(stem: string, system: RomSystem): string {
	return `${sanitizeFileName(stem)}${batterySaveExtension(system)}`;
}

/**
 * Format a byte count into a compact human-readable size label for UI display.
 *
 * @param bytes - Battery-save size in bytes.
 * @returns Formatted label (for example `'32 KB'` or `'512 B'`), or an empty string for non-positive/non-finite values.
 */
export function formatBatterySize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	const kb = bytes / 1024;
	return Number.isInteger(kb) ? `${kb} KB` : `${kb.toFixed(1)} KB`;
}

/**
 * Validate raw battery-save bytes before writing to OPFS or loading into a core.
 *
 * @param input - Raw file contents to validate.
 * @param system - Optional ROM system used to apply the Nintendo DS size limit when applicable.
 * @returns Defensive copy of the validated battery-save bytes.
 */
export function validateBatterySaveBytes(input: Uint8Array | ArrayBuffer, system?: RomSystem): Uint8Array {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	if (!bytes.length) {
		throw new Error('The selected battery save file is empty.');
	}
	if (bytes.length > batterySaveSizeLimit(system)) {
		throw new Error('This file is too large to be a cartridge battery save.');
	}
	if (isSaveStateBytes(bytes)) {
		throw new Error(
			'This file looks like a save state, not a battery save. Import save states into a slot instead.'
		);
	}
	if (hasRzipHeader(bytes)) throw new Error('The RetroArch battery save must be decompressed before storing it.');
	return bytes.slice();
}

/**
 * Prepare an imported battery save for confirmation and storage.
 *
 * @param input - Raw or RetroArch RZIP-compressed file contents.
 * @param system - Target system used to select the decoded size limit.
 * @returns Validated raw battery-save bytes.
 */
export async function decodeBatterySave(input: Uint8Array | ArrayBuffer, system?: RomSystem): Promise<Uint8Array> {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	const payload = hasRzipHeader(bytes) ? await decodeRzip(bytes, batterySaveSizeLimit(system)) : bytes;
	return validateBatterySaveBytes(payload, system);
}

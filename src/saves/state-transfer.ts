// Save-state file conversion at the Orcade boundary.
//
// Orcade exports raw core payloads. Nintendo DS slots wrap the stored payload
// with a ROM namespace header for local storage.
// Other emulators can wrap the payload in their own container.
//
// - RetroArch `.state`: an RASTATE1 container (a `MEM ` block holds the
//   payload), optionally compressed as RZIP (zlib or Zstandard chunks).
// - Desktop mGBA `.ss0`–`.ss9`: a PNG image; the payload sits
//   zlib-compressed in a `gbAs` chunk (`src/core/serialize.c` upstream).
// - Desktop Snes9x: a gzip-compressed snapshot (text header
//   `#!s9xsnp:<version>` followed by named blocks).
// - Raw payloads include Orcade exports, native melonDS states, and desktop
//   mGBA states without screenshots. mGBA payloads can include an extdata trailer.
//
// Detection is by magic bytes, never by extension: VBA `.ss0` and mGBA
// app `.ss0` are different formats.
//
// This module unwraps transfer containers and checks Snes9x snapshot versions
// before load. The engine is responsible for accepting or rejecting the state.
import { sanitizeFileName } from '../shared/file-name';
import { AUTO_SLOT, MANUAL_SLOTS } from './slots';
import { inflateBytes, u32le } from '../shared/binary';
import { decodeRzip, hasRzipHeader } from './rzip';

/** Detected outer container format of an imported save-state file. */
export type SaveStateFormat = 'retroarch-rzip' | 'retroarch-rastate' | 'mgba-png' | 'snes9x-gzip' | 'raw';

/** Raw core save-state payload extracted from an imported file along with its detected container format. */
export type UnwrappedState = {
	payload: Uint8Array;
	format: SaveStateFormat;
};

/** Highest Snes9x snapshot version the vendored core writes and reads. */
export const MAX_SNES_SNAPSHOT_VERSION = 12;

const RASTATE_MAGIC = 'RASTATE';
const RASTATE_VERSION = 1;
const RASTATE_BLOCK_HEADER_SIZE = 8;
const MELONDS_MAGIC = 'MELN';
const MAX_STATE_PAYLOAD_BYTES = 64 * 1024 * 1024;
// Allow container metadata and compression overhead above the payload limit.
const MAX_STATE_FILE_BYTES = 2 * MAX_STATE_PAYLOAD_BYTES;

function checkStateFileSize(size: number): void {
	if (size > MAX_STATE_FILE_BYTES) throw new Error('The save state file is too large.');
}

function checkStatePayloadSize(size: number): void {
	if (size > MAX_STATE_PAYLOAD_BYTES) throw new Error('The save state payload is too large.');
}

/**
 * Read a selected save state after checking its file size.
 *
 * @param file Selected save-state file.
 * @returns Raw file bytes for container decoding.
 */
export async function readSaveStateFile(file: Blob): Promise<ArrayBuffer> {
	checkStateFileSize(file.size);
	return file.arrayBuffer();
}
const PNG_SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const SNES_SNAPSHOT_MAGIC = '#!s9xsnp:';

function ascii(bytes: Uint8Array, start: number, length: number): string {
	let text = '';
	for (let index = start; index < start + length && index < bytes.length; index += 1) {
		text += String.fromCharCode(bytes[index]);
	}
	return text;
}

function startsWith(bytes: Uint8Array, prefix: string): boolean {
	return bytes.length >= prefix.length && ascii(bytes, 0, prefix.length) === prefix;
}

function u32be(bytes: Uint8Array, offset: number): number {
	return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function isPng(bytes: Uint8Array): boolean {
	return bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

function isGzip(bytes: Uint8Array): boolean {
	return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Check whether bytes begin with a recognized save-state container or snapshot signature.
 *
 * @param bytes - Leading bytes of a candidate file.
 * @returns True when the bytes match a recognized save-state signature.
 */
export function isSaveStateBytes(bytes: Uint8Array): boolean {
	return (
		startsWith(bytes, RASTATE_MAGIC) ||
		startsWith(bytes, SNES_SNAPSHOT_MAGIC) ||
		isNativeMelonDsState(bytes) ||
		isPng(bytes) ||
		isGzip(bytes)
	);
}

/**
 * Recognize the native melonDS state signature, regardless of its version.
 *
 * @param bytes File or unwrapped core payload bytes.
 * @returns True when the bytes start with `MELN`.
 */
export function isNativeMelonDsState(bytes: Uint8Array): boolean {
	return startsWith(bytes, MELONDS_MAGIC);
}

/** Slice the `MEM ` block out of a plain RASTATE1 container. */
function rastatePayload(bytes: Uint8Array): Uint8Array {
	if (bytes[7] !== RASTATE_VERSION) {
		throw new Error(`Unsupported RetroArch state container version ${bytes[7]}.`);
	}
	let offset = 8;
	while (offset + RASTATE_BLOCK_HEADER_SIZE <= bytes.length) {
		const name = ascii(bytes, offset, 4);
		const size = u32le(bytes, offset + 4);
		const dataStart = offset + RASTATE_BLOCK_HEADER_SIZE;
		if (dataStart + size > bytes.length) {
			throw new Error('This RetroArch state file is truncated.');
		}
		if (name === 'MEM ' && size > 0) {
			checkStatePayloadSize(size);
			return bytes.slice(dataStart, dataStart + size);
		}
		if (name === 'END ') break;
		// RetroArch pads each block to eight bytes but records its unpadded size.
		offset = dataStart + Math.ceil(size / 8) * 8;
	}
	throw new Error('This RetroArch state file has no core data block.');
}

/** Extract the zlib-compressed `gbAs` chunk from a desktop mGBA PNG state. */
async function mgbaPngPayload(bytes: Uint8Array): Promise<Uint8Array> {
	let offset = PNG_SIGNATURE.length;
	while (offset + 12 <= bytes.length) {
		const size = u32be(bytes, offset);
		const type = ascii(bytes, offset + 4, 4);
		const dataStart = offset + 8;
		if (dataStart + size + 4 > bytes.length) break;
		if (type === 'gbAs') {
			return inflateBytes(bytes.subarray(dataStart, dataStart + size), 'deflate', MAX_STATE_PAYLOAD_BYTES);
		}
		offset = dataStart + size + 4;
	}
	throw new Error('This PNG file is not an mGBA save state.');
}

/**
 * Convert any supported save-state container file into the raw core payload Orcade stores.
 * Throws an Error with a user-facing message for empty, truncated, or unsupported files.
 *
 * @param input - Imported save-state file bytes.
 * @returns Extracted raw payload and the detected container format.
 */
export async function unwrapSaveState(input: Uint8Array): Promise<UnwrappedState> {
	const bytes = input;
	checkStateFileSize(bytes.length);
	if (!bytes.length) throw new Error('The selected file is empty.');

	if (hasRzipHeader(bytes)) {
		const inner = await decodeRzip(bytes, MAX_STATE_PAYLOAD_BYTES);
		if (startsWith(inner, RASTATE_MAGIC)) {
			return { payload: rastatePayload(inner), format: 'retroarch-rzip' };
		}
		return { payload: inner, format: 'retroarch-rzip' };
	}
	if (startsWith(bytes, RASTATE_MAGIC)) {
		return { payload: rastatePayload(bytes), format: 'retroarch-rastate' };
	}
	if (isPng(bytes)) {
		return { payload: await mgbaPngPayload(bytes), format: 'mgba-png' };
	}
	if (isGzip(bytes)) {
		return { payload: await inflateBytes(bytes, 'gzip', MAX_STATE_PAYLOAD_BYTES), format: 'snes9x-gzip' };
	}
	checkStatePayloadSize(bytes.length);
	return { payload: bytes.slice(), format: 'raw' };
}

/**
 * Parse the snapshot format version number from a raw Snes9x state header.
 *
 * @param payload - Unwrapped save-state payload bytes.
 * @returns Parsed snapshot version number, or null if the `#!s9xsnp:` header is absent or malformed.
 */
export function snesSnapshotVersion(payload: Uint8Array): number | null {
	if (!startsWith(payload, SNES_SNAPSHOT_MAGIC)) return null;
	const digits = ascii(payload, SNES_SNAPSHOT_MAGIC.length, 4).trim();
	const version = Number.parseInt(digits, 10);
	return Number.isFinite(version) ? version : null;
}

/**
 * Refuse Snes9x payloads the vendored core cannot read: a missing
 * snapshot header, or a snapshot version newer than the core writes.
 * Older snapshots (version 10 and up, with the same block layout) load
 * through the core's own version-gated reader.
 *
 * @param payload - Unwrapped Snes9x save-state payload bytes to validate.
 */
export function checkSnesSnapshot(payload: Uint8Array): void {
	const version = snesSnapshotVersion(payload);
	if (version === null) {
		throw new Error('This file is not an Snes9x save state for this game.');
	}
	if (version > MAX_SNES_SNAPSHOT_VERSION) {
		throw new Error(
			`This state was made by a newer Snes9x (snapshot version ${version}). ` +
				'Orcade’s Snes9x core reads versions up to 12.'
		);
	}
}

/**
 * Build a sanitized download file name for an exported save slot using RetroArch slot naming.
 *
 * @param stem - Base ROM name without extension.
 * @param slot - Save slot index (`9` for auto-save, `0` for `.state`, or `1`–`7` for `.stateN`).
 * @returns Sanitized save-state file name.
 */
export function exportStateFileName(stem: string, slot: number): string {
	const clean = sanitizeFileName(stem);
	if (slot === AUTO_SLOT) return `${clean}.state.auto`;
	if (slot === MANUAL_SLOTS[0]) return `${clean}.state`;
	return `${clean}.state${slot}`;
}

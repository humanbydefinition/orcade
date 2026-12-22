// Cartridge formats, screen dimensions, and save namespaces.

/** Supported retro console system identifiers. */
export type RomSystem = 'gba' | 'gb' | 'gbc' | 'snes' | 'nds' | 'nes';

/** SNES cartridge memory mapping layout detected from the header. */
export type SnesMapping = 'lorom' | 'hirom' | 'exhirom';

/** Parsed metadata extracted from a cartridge header. */
export type HeaderInfo = {
	system: RomSystem;
	title: string;
	code: string | null;
	/** Bytes before the canonical cartridge image. SNES .smc copier headers and NES iNES headers (16, plus a 512-byte trainer) precede it. */
	headerBytes?: number;
	mapping?: SnesMapping | null;
};

/** Static metadata, screen geometry, and emulator core mapping for a console system. */
export type SystemDef = {
	id: RomSystem;
	label: string;
	short: string;
	extensions: readonly string[];
	/** Width divided by height, for the stage. */
	aspect: number;
	screenWidth: number;
	screenHeight: number;
	core: 'mgba' | 'snes' | 'melonds' | 'fceumm';
};

/** Registry of supported console system definitions indexed by `RomSystem`. */
export const SYSTEMS: Record<RomSystem, SystemDef> = {
	gba: {
		id: 'gba',
		label: 'Game Boy Advance',
		short: 'GBA',
		extensions: ['gba', 'agb'],
		aspect: 3 / 2,
		screenWidth: 240,
		screenHeight: 160,
		core: 'mgba',
	},
	gb: {
		id: 'gb',
		label: 'Game Boy',
		short: 'GB',
		extensions: ['gb', 'dmg', 'sgb'],
		aspect: 160 / 144,
		screenWidth: 160,
		screenHeight: 144,
		core: 'mgba',
	},
	gbc: {
		id: 'gbc',
		label: 'Game Boy Color',
		short: 'GBC',
		extensions: ['gbc', 'cgb'],
		aspect: 160 / 144,
		screenWidth: 160,
		screenHeight: 144,
		core: 'mgba',
	},
	snes: {
		id: 'snes',
		label: 'Super Nintendo',
		short: 'SNES',
		extensions: ['sfc', 'smc', 'fig', 'swc'],
		aspect: 256 / 224,
		screenWidth: 256,
		screenHeight: 224,
		core: 'snes',
	},
	nds: {
		id: 'nds',
		label: 'NDS',
		short: 'NDS',
		extensions: ['nds'],
		aspect: 256 / 384,
		screenWidth: 256,
		screenHeight: 384,
		core: 'melonds',
	},
	nes: {
		id: 'nes',
		label: 'Nintendo Entertainment System',
		short: 'NES',
		extensions: ['nes'],
		aspect: 256 / 240,
		screenWidth: 256,
		screenHeight: 240,
		core: 'fceumm',
	},
};

/** Canonical display and lookup order for supported console systems, by original release date. */
export const SYSTEM_ORDER: readonly RomSystem[] = ['nes', 'gb', 'snes', 'gbc', 'gba', 'nds'];

const EXTENSION_TO_SYSTEM = new Map<string, RomSystem>(
	SYSTEM_ORDER.flatMap((id) => SYSTEMS[id].extensions.map((ext) => [ext.toLowerCase(), id] as const))
);

/** Lowercase ROM extensions without leading dot, derived from SYSTEMS. */
export const ALL_ROM_EXTENSIONS: ReadonlySet<string> = new Set(EXTENSION_TO_SYSTEM.keys());

/**
 * Look up the system definition for a console, falling back to GBA if unknown.
 *
 * @param system Console system identifier.
 * @returns Matching `SystemDef` entry.
 */
export function systemDef(system: RomSystem): SystemDef {
	return SYSTEMS[system] ?? SYSTEMS.gba;
}

/**
 * Resolve a `RomSystem` from a file name or file extension.
 *
 * @param nameOrExt File name or extension string (with or without leading dot).
 * @returns Matched console system, or `null` if the extension is unrecognized.
 */
export function systemFromExtension(nameOrExt: string | null | undefined): RomSystem | null {
	return EXTENSION_TO_SYSTEM.get(extensionOf(nameOrExt)) ?? null;
}

/**
 * Return the OPFS engine directory name used to store saves for a console system.
 *
 * @param system Console system identifier.
 * @returns Save directory key (`mgba`, `snes9x`, `melonds`, or `fceumm`).
 */
export function saveEngineDir(system: RomSystem): 'mgba' | 'snes9x' | 'melonds' | 'fceumm' {
	const { core } = systemDef(system);
	return core === 'snes' ? 'snes9x' : core;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
	if (start >= bytes.length) return '';
	const end = Math.min(bytes.length, start + length);
	let text = '';
	for (let index = start; index < end; index += 1) {
		const byte = bytes[index];
		if (byte === 0) break;
		text += String.fromCharCode(byte);
	}
	return text;
}

function printable(value: string, fallback: string): string {
	const cleaned = value
		.replace(/\0/g, ' ')
		.replace(/[^\x20-\x7e]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return cleaned || fallback;
}

function extensionOf(fileType: string | null | undefined): string {
	return (fileType ?? '').toLowerCase().replace(/^.*\./, '').replace(/^\./, '').trim();
}

type SnesHeader = {
	base: number;
	mapping: SnesMapping;
	title: string;
	valid: boolean;
	score: number;
};

function readSnesHeader(bytes: Uint8Array, base: number, mapping: SnesMapping): SnesHeader | null {
	if (base < 0 || base + 0x40 > bytes.length) return null;
	const title = printable(ascii(bytes, base, 21), '');
	const complement = bytes[base + 0x1c] | (bytes[base + 0x1d] << 8);
	const checksum = bytes[base + 0x1e] | (bytes[base + 0x1f] << 8);
	const valid = (complement ^ checksum) === 0xffff && checksum !== 0;
	let score = 0;
	if (valid) score += 20;
	if (title.length >= 4) score += Math.min(title.length, 10);
	if (mapping === 'hirom') score += 1;
	return { base, mapping, title, valid, score };
}

function snesHeader(bytes: Uint8Array, offset: number): SnesHeader | null {
	const candidates: Array<[number, SnesMapping]> = [
		[0x7fc0 + offset, 'lorom'],
		[0xffc0 + offset, 'hirom'],
		[0x40ffc0 + offset, 'exhirom'],
	];
	const headers = candidates
		.map(([base, mapping]) => readSnesHeader(bytes, base, mapping))
		.filter((header): header is SnesHeader => Boolean(header));
	const valid = headers.filter((header) => header.valid).sort((left, right) => right.score - left.score);
	if (valid[0]) return valid[0];
	if (headers.length === 0) return null;
	return headers.sort((left, right) => right.score - left.score)[0];
}

function identifySnes(bytes: Uint8Array, explicit: boolean): HeaderInfo | null {
	// A .smc usually has a 512-byte copier header. Only strip it when the checksum
	// validates after the offset; otherwise keep the file as it is.
	const offsets = bytes.length % 1024 === 512 ? [0, 512] : [0];
	let best: { header: SnesHeader; offset: number } | null = null;
	for (const offset of offsets) {
		const header = snesHeader(bytes, offset);
		if (!header) continue;
		if (!best || (header.valid && !best.header.valid) || header.score > best.header.score) {
			best = { header, offset };
		}
	}

	if (!best) {
		return explicit
			? {
					system: 'snes',
					title: 'SNES ROM',
					code: null,
					headerBytes: 0,
					mapping: null,
				}
			: null;
	}

	// An unknown suffix only becomes SNES when the checksum is unmistakable.
	if (!explicit && !best.header.valid) return null;

	return {
		system: 'snes',
		title: best.header.title || 'SNES ROM',
		code: null,
		headerBytes: best.offset,
		mapping: best.header.mapping,
	};
}

/** DS executable ranges and, for extensionless input, the cartridge header CRC. */
function identifyDs(bytes: Uint8Array, explicit: boolean, imageSize: number): HeaderInfo | null {
	if (bytes.length < 0x200 || imageSize < 0x1000) return null;
	const unit = bytes[0x12];
	if (unit !== 0 && unit !== 2 && unit !== 3) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (const field of [0x20, 0x30]) {
		const offset = view.getUint32(field, true);
		const length = view.getUint32(field + 12, true);
		if (offset < 0x200 || length < 4 || offset > imageSize || length > imageSize - offset) return null;
	}
	if (!explicit) {
		// CRC-16/IBM with an initial value of 0xffff, as stored by the DS cartridge header.
		let crc = 0xffff;
		for (let index = 0; index < 0x15e; index += 1) {
			crc ^= bytes[index];
			for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xa001 : 0);
		}
		if (crc !== view.getUint16(0x15e, true)) return null;
	}
	return {
		system: 'nds',
		title: printable(ascii(bytes, 0, 12), 'Nintendo DS ROM'),
		code: ascii(bytes, 0x0c, 4).trim() || null,
		headerBytes: 0,
	};
}

/** NES iNES/NES 2.0 magic and header layout. The 16-byte header has no title field; a trainer flag adds 512 bytes before the canonical image. */
function identifyNes(bytes: Uint8Array, explicit: boolean): HeaderInfo | null {
	const hasMagic =
		bytes.length >= 4 && bytes[0] === 0x4e && bytes[1] === 0x45 && bytes[2] === 0x53 && bytes[3] === 0x1a;
	if (!hasMagic) {
		return explicit ? { system: 'nes', title: 'NES ROM', code: null, headerBytes: 0, mapping: null } : null;
	}
	const trainer = bytes.length > 6 && (bytes[6] & 0x04) !== 0;
	return { system: 'nes', title: 'NES ROM', code: null, headerBytes: trainer ? 528 : 16, mapping: null };
}

/**
 * Read the cartridge header. GBA ROMs have a title at 0xA0, a game code at 0xAC and
 * the fixed byte 0x96 at 0xB2. GB/GBC ROMs have a title at 0x134 and a CGB flag at
 * 0x143. SNES ROMs have a title and checksum at 0x7FC0 (LoROM), 0xFFC0 (HiROM) or
 * 0x40FFC0 (ExHiROM), plus an optional 512-byte .smc copier header. NES ROMs start
 * with the iNES magic and a 16-byte header, plus a 512-byte trainer when flagged.
 *
 * @param input Full ROM bytes or a leading header slice.
 * @param fileType Optional file name or extension hint used to disambiguate formats.
 * @param imageSize Optional full cartridge byte length when `input` is a partial slice.
 * @returns Parsed `HeaderInfo`, or `null` if the bytes cannot be identified.
 */
export function identifyHeader(
	input: ArrayBuffer | Uint8Array,
	fileType?: string | null,
	imageSize?: number
): HeaderInfo | null {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	const explicitSystem = systemFromExtension(fileType);
	if (explicitSystem === 'nds') return identifyDs(bytes, true, imageSize ?? bytes.length);
	if (explicitSystem === 'nes') return identifyNes(bytes, true);
	if (!explicitSystem) {
		const ds = identifyDs(bytes, false, imageSize ?? bytes.length);
		if (ds) return ds;
		const nes = identifyNes(bytes, false);
		if (nes) return nes;
	}
	const looksGba = bytes.length > 0xb2 && bytes[0xb2] === 0x96;

	if (explicitSystem === 'gba' || (looksGba && explicitSystem !== 'snes')) {
		return {
			system: 'gba',
			title: printable(ascii(bytes, 0xa0, 12), 'GBA ROM'),
			code: printable(ascii(bytes, 0xac, 4), '') || null,
			headerBytes: 0,
			mapping: null,
		};
	}

	const snes = identifySnes(bytes, explicitSystem === 'snes');
	if (snes) return snes;

	if (explicitSystem !== 'gb' && explicitSystem !== 'gbc') {
		// Only sniff unknown names when the header is unmistakable.
		if (bytes.length <= 0x143) return null;
		const flag = bytes[0x143];
		if (flag !== 0x80 && flag !== 0xc0) return null;
	}

	const cgbFlag = bytes.length > 0x143 ? bytes[0x143] : 0;
	// 0x80 means "CGB enhanced" and still runs on a DMG; only 0xC0 is CGB-only.
	const system: RomSystem = explicitSystem === 'gbc' || cgbFlag === 0xc0 ? 'gbc' : 'gb';
	const title = printable(ascii(bytes, 0x134, 16), system === 'gbc' ? 'GBC ROM' : 'GB ROM');
	return { system, title, code: null, headerBytes: 0, mapping: null };
}

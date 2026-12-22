// In-memory DAT lookup index and cartridge matching.
import type { RomSystem } from '../../shared/systems';
import type { DatEntry, DatIndex, DatMatchInput } from './types';

function normalizeCrc32(value: string): string {
	return value.toLowerCase().padStart(8, '0');
}

/**
 * Build SHA-1 and CRC32+size lookup maps from a list of DAT entries.
 *
 * @param entries DAT entries to index.
 * @returns Indexed lookup structure for fast cartridge matching.
 */
export function buildDatIndex(entries: DatEntry[]): DatIndex {
	const bySha1 = new Map<string, DatEntry>();
	const byCrcSize = new Map<string, DatEntry[]>();
	for (const entry of entries) {
		// Stored entries predate parse-time normalization; index them the same
		// way buildContent and matchDat normalize lookup values.
		if (entry.sha1) bySha1.set(`${entry.system}:${entry.sha1.toLowerCase()}`, entry);
		if (entry.crc32) {
			const key = `${entry.system}:${normalizeCrc32(entry.crc32)}:${entry.size}`;
			const list = byCrcSize.get(key) ?? [];
			list.push(entry);
			byCrcSize.set(key, list);
		}
	}
	return { entries, bySha1, byCrcSize };
}

/**
 * Create an empty {@link DatIndex} with no entries.
 *
 * @returns Empty DAT index instance.
 */
export function emptyDatIndex(): DatIndex {
	return { entries: [], bySha1: new Map(), byCrcSize: new Map() };
}

function matchCrc(
	index: DatIndex,
	system: RomSystem,
	crc32: string,
	size: number,
	code: string | null | undefined
): DatEntry | null {
	if (!crc32) return null;
	const candidates = index.byCrcSize.get(`${system}:${normalizeCrc32(crc32)}:${size}`) ?? [];
	if (candidates.length === 1) return candidates[0];
	if (candidates.length > 1) {
		const bySerial = candidates.find(
			(candidate) => code && candidate.serial && candidate.serial.toUpperCase() === code.toUpperCase()
		);
		return bySerial ?? candidates[0];
	}
	return null;
}

/**
 * Look up a cartridge in a DAT index by full or canonical SHA-1, falling back to CRC32+size.
 *
 * @param index DAT index to search.
 * @param system Target ROM system namespace.
 * @param input Cartridge checksums, size, and optional header code for disambiguation.
 * @returns Matching DAT entry, or `null` when no entry matches.
 */
export function matchDat(index: DatIndex, system: RomSystem, input: DatMatchInput): DatEntry | null {
	if (input.sha1) {
		const hit = index.bySha1.get(`${system}:${input.sha1.toLowerCase()}`);
		if (hit) return hit;
	}
	if (input.canonicalSha1) {
		const hit = index.bySha1.get(`${system}:${input.canonicalSha1.toLowerCase()}`);
		if (hit) return hit;
	}
	return (
		matchCrc(index, system, input.crc32, input.size, input.code) ??
		matchCrc(index, system, input.canonicalCrc32 ?? '', input.canonicalSize ?? 0, input.code)
	);
}

// DAT catalog domain types.
import type { RomSystem } from '../../shared/systems';

/** Release classification inferred from DAT categories or ROM filename tags. */
export type ReleaseStatus =
	'retail' | 'beta' | 'proto' | 'demo' | 'sample' | 'debug' | 'hack' | 'translation' | 'unlicensed' | 'unknown';

/** Single parsed ROM release entry from a No-Intro or Logiqx DAT catalog. */
export type DatEntry = {
	system: RomSystem;
	name: string;
	baseName: string;
	region: string[];
	languages: string[];
	revision: string | null;
	status: ReleaseStatus;
	serial: string | null;
	size: number;
	crc32: string;
	sha1: string;
};

/** In-memory lookup tables indexing DAT entries by SHA-1 and CRC32+size. */
export type DatIndex = {
	entries: DatEntry[];
	bySha1: Map<string, DatEntry>;
	byCrcSize: Map<string, DatEntry[]>;
};

/** Release metadata extracted from parenthesized and bracketed ROM filename tags. */
export type NameTags = {
	baseTitle: string;
	region: string[];
	languages: string[];
	revision: string | null;
	status: ReleaseStatus;
};

/** Full and canonical checksums and identifiers used to match a cartridge against a DAT index. */
export type DatMatchInput = {
	sha1: string;
	crc32: string;
	size: number;
	code?: string | null;
	canonicalSha1?: string | null;
	canonicalCrc32?: string | null;
	canonicalSize?: number | null;
};

/** Preset region preference order used for 1G1R selection and variant sorting. */
export type RegionPriority = 'us-eu-jp' | 'eu-us-jp' | 'jp-us-eu';

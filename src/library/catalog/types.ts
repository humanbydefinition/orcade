// Shared ROM library domain record types.
import type { HeaderInfo, RomSystem } from '../../shared/systems';

/** Canonical per-ROM record keyed by content SHA-1 hash, storing hashes, metadata, and play stats. */
export type ContentRecord = {
	contentId: string;
	sha1: string;
	crc32: string;
	size: number;
	/** Hash of the cartridge image without a .smc copier header, when one exists. */
	canonicalSha1: string | null;
	canonicalCrc32: string | null;
	canonicalSize: number | null;
	/** Bytes before the canonical image (0, or 512 for .smc). */
	headerBytes: number;
	system: RomSystem;
	/** Friendly, editable display title. */
	title: string;
	customTitle: string | null;
	code: string | null;
	addedAt: number;
	favorite: boolean;
	playCount: number;
	lastPlayedAt: number | null;
	datName: string | null;
	region: string[];
	languages: string[];
	revision: string | null;
	status: string;
	serial: string | null;
	groupKey: string;
	variantLabel: string;
};

/** On-disk file location mapping a source path to a deduplicated content record. */
export type LocationRecord = {
	id: string;
	contentId: string;
	sourceId: string;
	relativePath: string;
	fileName: string;
	size: number;
	modifiedAt: number;
	missing: boolean;
	lastSeenAt: number;
};

/** Hydrated library game entry combining a content record with its file locations and playtime. */
export type GameRecord = ContentRecord & {
	locations: LocationRecord[];
	sourceId: string;
	relativePath: string;
	fileName: string;
	missing: boolean;
	versionCount?: number;
	playtimeMs: number;
};

/** Registered library source (imported folder or file collection) with scan statistics. */
export type LibrarySource = {
	id: string;
	name: string;
	kind: 'folder' | 'files';
	addedAt: number;
	lastScanAt: number | null;
	counts: Partial<Record<RomSystem, number>>;
	fingerprint: string | null;
	fileCount: number;
	totalSize: number;
};

/** Result of scanning a single file entry, including header info, checksums, and change state. */
export type ScannedLocation = {
	relativePath: string;
	fileName: string;
	size: number;
	modifiedAt: number;
	header: HeaderInfo | null;
	sha1: string | null;
	crc32: string | null;
	canonicalSha1: string | null;
	canonicalCrc32: string | null;
	canonicalSize: number | null;
	headerBytes: number;
	contentId: string | null;
	changed: boolean;
};

/** Synthetic source ID owning loose-file ROM imports. */
export const IMPORTS_SOURCE_ID = 'imports';

/** Subset of {@link ContentRecord} fields recomputed from DAT catalogs and filename tags. */
export type DerivedMetadata = Pick<
	ContentRecord,
	'datName' | 'region' | 'languages' | 'revision' | 'status' | 'serial' | 'groupKey' | 'variantLabel'
>;

/**
 * Create the synthetic {@link LibrarySource} record that owns loose-file imports.
 *
 * @returns Newly initialized imports source record.
 */
export function importsSource(): LibrarySource {
	return {
		id: IMPORTS_SOURCE_ID,
		name: 'Imports',
		kind: 'files',
		addedAt: Date.now(),
		lastScanAt: null,
		counts: {},
		fingerprint: null,
		fileCount: 0,
		totalSize: 0,
	};
}

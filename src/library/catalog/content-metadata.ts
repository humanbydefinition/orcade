import { friendlyTitle } from '../../shared/rom';
import type { RomSystem } from '../../shared/systems';
import type { ContentRecord, DerivedMetadata } from './types';
import { groupKeyFor, variantLabel } from './editions';
import { matchDat } from '../dat/match-index';
import { parseNameTags } from '../dat/name-tags';
import type { DatIndex } from '../dat/types';

/** Raw cartridge metadata and checksums used to construct a normalized content record. */
export type ContentInput = {
	sha1: string;
	crc32: string;
	size: number;
	fileName: string;
	header: { system: RomSystem; title: string; code: string | null; headerBytes?: number };
	canonical?: {
		canonicalSha1: string | null;
		canonicalCrc32: string | null;
		canonicalSize: number | null;
		headerBytes: number;
	} | null;
	addedAt?: number;
};

type ContentMetadataInput = Pick<
	ContentRecord,
	'sha1' | 'crc32' | 'size' | 'system' | 'code' | 'serial' | 'canonicalSha1' | 'canonicalCrc32' | 'canonicalSize'
>;

/**
 * Derive DAT-backed and filename-parsed metadata for a content record.
 *
 * @param content Base content record containing checksums, size, system, and header identifiers.
 * @param fileName File name used to parse region, language, revision, and status tags.
 * @param index DAT index searched for canonical title and release metadata.
 * @returns Derived metadata fields including group key and variant label.
 */
export function projectContentMetadata(
	content: ContentMetadataInput,
	fileName: string,
	index: DatIndex
): DerivedMetadata {
	const dat = matchDat(index, content.system, {
		sha1: content.sha1,
		crc32: content.crc32,
		size: content.size,
		code: content.code,
		canonicalSha1: content.canonicalSha1,
		canonicalCrc32: content.canonicalCrc32,
		canonicalSize: content.canonicalSize,
	});
	const tags = parseNameTags(fileName);
	const region = dat?.region ?? tags.region;
	const languages = dat?.languages ?? tags.languages;
	const revision = dat?.revision ?? tags.revision;
	const status = dat?.status ?? tags.status;
	const serial = dat?.serial ?? content.code ?? content.serial;
	const baseTitle = dat?.baseName ?? tags.baseTitle;
	return {
		datName: dat?.name ?? null,
		region,
		languages,
		revision,
		status,
		serial,
		groupKey: groupKeyFor({ baseTitle, serial, system: content.system, dat, status, fileName, revision }),
		variantLabel: variantLabel({ region, revision, status }),
	};
}

/**
 * Construct a normalized content record enriched with derived DAT and filename metadata.
 *
 * @param args Raw cartridge hashes, size, file name, and header metadata.
 * @param index DAT index used to resolve canonical metadata.
 * @returns Complete content record with derived metadata merged in.
 */
export function buildContent(args: ContentInput, index: DatIndex): ContentRecord {
	const canonical = args.canonical ?? null;
	const content = {
		contentId: args.sha1,
		sha1: args.sha1,
		crc32: args.crc32,
		size: args.size,
		canonicalSha1: canonical?.canonicalSha1 ?? null,
		canonicalCrc32: canonical?.canonicalCrc32 ?? null,
		canonicalSize: canonical?.canonicalSize ?? null,
		headerBytes: canonical?.headerBytes ?? args.header.headerBytes ?? 0,
		system: args.header.system,
		title: friendlyTitle(args.fileName, args.header),
		code: args.header.code,
		addedAt: args.addedAt ?? Date.now(),
		customTitle: null,
		favorite: false,
		playCount: 0,
		lastPlayedAt: null,
		serial: null,
	};
	const metadata = projectContentMetadata(content, args.fileName, index);
	return { ...content, ...metadata, code: content.code ?? metadata.serial };
}

/** Subset of cartridge inspection fields needed to construct a content record with canonical hashes. */
export type CanonicalInspectionFields = {
	sha1: string;
	crc32: string;
	header: ContentInput['header'];
	canonicalSha1: string | null;
	canonicalCrc32: string | null;
	canonicalSize: number | null;
	headerBytes: number;
};

/**
 * Build a content record with canonical DAT hashes from a cartridge inspection result.
 *
 * @param inspection Cartridge inspection fields containing full and canonical checksums and header metadata.
 * @param size Raw file size in bytes.
 * @param fileName Source file name used for display title and tag parsing.
 * @param datIndex DAT index used to resolve canonical release metadata.
 * @returns Normalized content record populated with derived metadata.
 */
export function buildCartridgeContent(
	inspection: CanonicalInspectionFields,
	size: number,
	fileName: string,
	datIndex: DatIndex
): ContentRecord {
	return buildContent(
		{
			sha1: inspection.sha1,
			crc32: inspection.crc32,
			size,
			fileName,
			header: inspection.header,
			canonical: {
				canonicalSha1: inspection.canonicalSha1,
				canonicalCrc32: inspection.canonicalCrc32,
				canonicalSize: inspection.canonicalSize,
				headerBytes: inspection.headerBytes,
			},
		},
		datIndex
	);
}

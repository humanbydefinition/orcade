import type { ContentRecord } from '../../src/library/catalog/types';

/**
 * Construct a complete content fixture with test defaults.
 *
 * @param raw Fixture overrides plus the content ID.
 * @returns Complete {@link ContentRecord}.
 */
export function makeContentRecord(raw: Partial<ContentRecord> & { contentId: string }): ContentRecord {
	return {
		contentId: raw.contentId,
		sha1: raw.sha1 ?? raw.contentId,
		crc32: raw.crc32 ?? '',
		size: raw.size ?? 0,
		canonicalSha1: raw.canonicalSha1 ?? null,
		canonicalCrc32: raw.canonicalCrc32 ?? null,
		canonicalSize: raw.canonicalSize ?? null,
		headerBytes: raw.headerBytes ?? 0,
		system: raw.system ?? 'gba',
		title: raw.title ?? 'ROM',
		customTitle: raw.customTitle ?? null,
		code: raw.code ?? null,
		addedAt: raw.addedAt ?? Date.now(),
		favorite: raw.favorite ?? false,
		playCount: raw.playCount ?? 0,
		lastPlayedAt: raw.lastPlayedAt ?? null,
		datName: raw.datName ?? null,
		region: raw.region ?? [],
		languages: raw.languages ?? [],
		revision: raw.revision ?? null,
		status: raw.status ?? 'unknown',
		serial: raw.serial ?? null,
		groupKey: raw.groupKey ?? raw.contentId,
		variantLabel: raw.variantLabel ?? '',
	};
}

// Preserve per-game stats across library removal and reimport.
import type { ContentRecord } from '../../library/catalog/types';
import { requestValue } from './connection';
import { STORE_CONTENTS, STORE_BLOBS, STORE_LOCATIONS, STORE_STATS } from './schema';

/** User-owned per-game stats preserved across content deletion, keyed by content SHA-1. */
type PreservedStats = Pick<ContentRecord, 'lastPlayedAt' | 'playCount' | 'favorite' | 'customTitle'>;

function hasPreservedStats(stats: PreservedStats): boolean {
	return stats.lastPlayedAt !== null || stats.playCount > 0 || stats.favorite || stats.customTitle !== null;
}

/**
 * Copy a content record's user stats into the stats store before the record is deleted.
 *
 * @param transaction Active readwrite transaction.
 * @param contentId Content record identifier.
 * @returns Whether the content record existed.
 */
export async function preserveContentStats(transaction: IDBTransaction, contentId: string): Promise<boolean> {
	const content = await requestValue(
		transaction.objectStore(STORE_CONTENTS).get(contentId) as IDBRequest<ContentRecord | undefined>
	);
	if (!content) return false;
	const stats: PreservedStats = {
		lastPlayedAt: content.lastPlayedAt,
		playCount: content.playCount,
		favorite: content.favorite,
		customTitle: content.customTitle,
	};
	if (hasPreservedStats(stats)) transaction.objectStore(STORE_STATS).put(stats, contentId);
	return true;
}

/** Stores participating in content and ROM-copy removal. */
export const CONTENT_REMOVAL_STORES = [STORE_CONTENTS, STORE_LOCATIONS, STORE_BLOBS, STORE_STATS];

/**
 * Preserve user stats, then delete a content record and its cached ROM copy.
 *
 * @param tx Active readwrite transaction.
 * @param contentId Content record identifier.
 * @returns Whether the content record existed.
 */
export async function removeContentAndCopy(tx: IDBTransaction, contentId: string): Promise<boolean> {
	const existed = await preserveContentStats(tx, contentId);
	tx.objectStore(STORE_CONTENTS).delete(contentId);
	tx.objectStore(STORE_BLOBS).delete(contentId);
	return existed;
}

/**
 * Apply preserved stats for a newly created content record and consume the tombstone.
 * Returns the content unchanged when no stats were preserved for its SHA-1.
 *
 * @param transaction Active readwrite transaction.
 * @param content Content record to restore stats onto.
 * @returns Content record with preserved stats applied.
 */
export async function restoreContentStats(transaction: IDBTransaction, content: ContentRecord): Promise<ContentRecord> {
	const stats = await requestValue(
		transaction.objectStore(STORE_STATS).get(content.contentId) as IDBRequest<PreservedStats | undefined>
	);
	if (!stats) return content;
	transaction.objectStore(STORE_STATS).delete(content.contentId);
	return {
		...content,
		lastPlayedAt: typeof stats.lastPlayedAt === 'number' ? stats.lastPlayedAt : content.lastPlayedAt,
		playCount: typeof stats.playCount === 'number' ? stats.playCount : content.playCount,
		favorite: typeof stats.favorite === 'boolean' ? stats.favorite : content.favorite,
		customTitle: typeof stats.customTitle === 'string' ? stats.customTitle : content.customTitle,
	};
}

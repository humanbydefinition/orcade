// Shared play-history update used by both the library and raw ROM editor.
import type { ContentRecord } from '../catalog/types';
import { updateContent as updateContentDefault } from '../../storage/indexed-db/catalog';

/** Options for {@link recordPlayStarted}. */
export type RecordPlayStartedOptions = {
	/** Override the content update adapter. */
	updateContent?: typeof updateContentDefault;
	/** Clock used for the last-played timestamp. */
	now?: () => number;
};

/**
 * Increment a game's play count and record when it was last played.
 *
 * @param contentId Content record identifier.
 * @param options Optional adapter and clock overrides.
 * @returns Updated content record, or null when the content no longer exists.
 */
export async function recordPlayStarted(
	contentId: string,
	options: RecordPlayStartedOptions = {}
): Promise<ContentRecord | null> {
	const update = options.updateContent ?? updateContentDefault;
	const now = options.now ?? Date.now;
	return update(contentId, (played) => {
		played.lastPlayedAt = now();
		played.playCount += 1;
	});
}

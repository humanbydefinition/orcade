// Pure library views: counts, filters, version grouping, 1G1R, and labels.
import type { GameRecord } from './types';
import type { RomSystem } from '../../shared/systems';
import { SYSTEM_ORDER } from '../../shared/systems';
import { regionRank, revisionRank, statusRank } from './editions';
import type { RegionPriority } from '../dat/types';

/** Active category filter for the library view: all games, a single system, or favorites. */
export type LibraryFilter = 'all' | RomSystem | 'favorite';

/** Sort order for games displayed in the library view. */
export type LibrarySort = 'name' | 'added' | 'played' | 'playtime';

const durationFormatter = (() => {
	const DurationFormat = (
		Intl as unknown as {
			DurationFormat?: new (
				locale?: string,
				options?: { style: string }
			) => {
				format(value: { hours: number; minutes: number }): string;
			};
		}
	).DurationFormat;
	return DurationFormat ? new DurationFormat('en', { style: 'narrow' }) : null;
})();

const nameCollator = new Intl.Collator(undefined, { sensitivity: 'base' });

/**
 * Format a playtime duration in milliseconds into a compact human-readable label.
 *
 * @param ms Playtime duration in milliseconds.
 * @returns Formatted duration string, or an empty string for non-positive or non-finite values.
 */
export function formatPlaytime(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return '';
	const minutes = Math.floor(ms / 60_000);
	if (!minutes) return 'Less than 1 min';
	const hours = Math.floor(minutes / 60);
	const remainder = minutes % 60;
	if (durationFormatter) return durationFormatter.format({ hours, minutes: remainder });
	return hours ? `${hours}h${remainder ? ` ${remainder}m` : ''}` : `${minutes}m`;
}

/** Ordered list of all supported library filter values. */
export const LIBRARY_FILTERS: readonly LibraryFilter[] = ['all', ...SYSTEM_ORDER, 'favorite'];

/**
 * Check whether an unknown value is a valid {@link LibraryFilter}.
 *
 * @param value Value to validate.
 * @returns `true` if `value` is a recognized library filter.
 */
export function isLibraryFilter(value: unknown): value is LibraryFilter {
	return typeof value === 'string' && (LIBRARY_FILTERS as readonly string[]).includes(value);
}

/** Filter, search, sort, and 1G1R deduplication parameters for querying the library. */
export type LibraryQuery = {
	filter: LibraryFilter;
	query: string;
	sort: LibrarySort;
	onePerGame?: boolean;
	regionOrder?: RegionPriority;
};

/**
 * Return the preferred display title for a game, favoring a non-empty custom title.
 *
 * @param game Game record to label.
 * @returns Trimmed custom title if set, otherwise the default title.
 */
export function displayName(game: GameRecord): string {
	const custom = game.customTitle?.trim();
	return custom || game.title;
}

/**
 * Count how many games match each library filter bucket.
 *
 * @param games List of library games to tally.
 * @returns Map from each {@link LibraryFilter} to its matching game count.
 */
export function libraryCounts(games: GameRecord[]): Record<LibraryFilter, number> {
	const counts = { all: games.length, favorite: 0 } as Record<LibraryFilter, number>;
	for (const system of SYSTEM_ORDER) counts[system] = 0;
	for (const game of games) {
		counts[game.system] += 1;
		if (game.favorite) counts.favorite += 1;
	}
	return counts;
}

function matches(game: GameRecord, filter: LibraryFilter): boolean {
	if (filter === 'all') return true;
	if (filter === 'favorite') return game.favorite;
	return game.system === filter;
}

function searchable(game: GameRecord): string {
	return [
		displayName(game),
		game.title,
		game.fileName,
		game.code ?? '',
		game.serial ?? '',
		game.datName ?? '',
		game.variantLabel,
		game.region.join(' '),
		game.locations.map((location) => location.fileName).join(' '),
	]
		.join(' ')
		.toLowerCase();
}

/**
 * Count how many variants share each group key and attach `versionCount` to shallow copies.
 *
 * @param games Games to annotate with group variant counts.
 * @returns New array of game records with `versionCount` populated.
 */
export function annotateVersions(games: GameRecord[]): GameRecord[] {
	const counts = new Map<string, number>();
	for (const game of games) counts.set(game.groupKey, (counts.get(game.groupKey) ?? 0) + 1);
	return games.map((game) => ({ ...game, versionCount: counts.get(game.groupKey) ?? 1 }));
}

function variantOrder(left: GameRecord, right: GameRecord, order: RegionPriority): number {
	const leftRank = regionRank(left.region, order);
	const rightRank = regionRank(right.region, order);
	if (leftRank !== rightRank) return leftRank - rightRank;
	const status = statusRank(left.status) - statusRank(right.status);
	if (status !== 0) return status;
	const revision = revisionRank(right.revision) - revisionRank(left.revision);
	if (revision !== 0) return revision;
	return nameCollator.compare(displayName(left), displayName(right));
}

/**
 * Select one preferred variant per game group (1G1R) by retail status, availability, region, and revision.
 *
 * @param games Candidate game records across groups.
 * @param order Preferred region priority order.
 * @returns Deduplicated list containing the highest-ranked variant for each group.
 */
export function applyOnePerGame(games: GameRecord[], order: RegionPriority = 'us-eu-jp'): GameRecord[] {
	const groups = new Map<string, GameRecord[]>();
	for (const game of games) {
		const list = groups.get(game.groupKey) ?? [];
		list.push(game);
		groups.set(game.groupKey, list);
	}
	const chosen: GameRecord[] = [];
	for (const list of groups.values()) {
		// A retail release outranks a beta or prototype in any region.
		const retail = list.filter((game) => game.status === 'retail');
		const pool = retail.length > 0 ? retail : list;
		const sorted = [...pool].sort((left, right) => {
			if (left.missing !== right.missing) return left.missing ? 1 : -1;
			return variantOrder(left, right, order);
		});
		if (sorted[0]) chosen.push(sorted[0]);
	}
	return chosen;
}

/**
 * Filter, optionally deduplicate (1G1R), sort, and annotate library games for display.
 *
 * @param games Full set of library game records.
 * @param options Active filter, search query, sort order, and 1G1R settings.
 * @returns Ordered list of games ready for rendering.
 */
export function visibleGames(games: GameRecord[], options: LibraryQuery): GameRecord[] {
	const query = options.query.trim().toLowerCase();
	const filtered = games.filter(
		(game) => matches(game, options.filter) && (query.length === 0 || searchable(game).includes(query))
	);

	const byName = (left: GameRecord, right: GameRecord): number =>
		nameCollator.compare(displayName(left), displayName(right));

	const chosen = options.onePerGame ? applyOnePerGame(filtered, options.regionOrder ?? 'us-eu-jp') : filtered;
	const sorted = chosen.sort((left, right) => {
		if (left.missing !== right.missing) return left.missing ? 1 : -1;
		if (options.sort === 'playtime') return (right.playtimeMs ?? 0) - (left.playtimeMs ?? 0) || byName(left, right);
		if (options.sort === 'added') return right.addedAt - left.addedAt || byName(left, right);
		if (options.sort === 'played') {
			const leftAt = left.lastPlayedAt ?? 0;
			const rightAt = right.lastPlayedAt ?? 0;
			if (leftAt !== rightAt) return rightAt - leftAt;
			return byName(left, right);
		}
		const name = byName(left, right);
		if (name !== 0) return name;
		return variantOrder(left, right, options.regionOrder ?? 'us-eu-jp');
	});

	return options.onePerGame ? sorted : annotateVersions(sorted);
}

/**
 * Return the most recently played non-missing games, ordered newest first.
 *
 * @param games Library games to filter and sort.
 * @param limit Maximum number of recent games to return.
 * @returns Up to `limit` recently played available games.
 */
export function recentGames(games: GameRecord[], limit = 8): GameRecord[] {
	return games
		.filter((game) => game.lastPlayedAt !== null && !game.missing)
		.sort((left, right) => (right.lastPlayedAt ?? 0) - (left.lastPlayedAt ?? 0))
		.slice(0, limit);
}

/**
 * Format a byte count as a compact size label.
 *
 * @param bytes File size in bytes.
 * @returns Formatted size string, or an empty string for non-positive or non-finite values.
 */
export function formatSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	const gigabytes = bytes / (1024 * 1024 * 1024);
	if (gigabytes >= 1) return `${gigabytes.toFixed(1)} GB`;
	const megabytes = bytes / (1024 * 1024);
	if (megabytes >= 1) return `${megabytes.toFixed(megabytes >= 10 ? 0 : 1)} MB`;
	return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Format a timestamp relative to `now` (e.g. `just now`, `5m ago`, `2d ago`) or as a short date.
 *
 * @param at Unix timestamp in milliseconds, or `null` when unavailable.
 * @param now Reference timestamp in milliseconds.
 * @returns Relative time string, short locale date for older timestamps, or an empty string.
 */
export function formatRelativeTime(at: number | null, now = Date.now()): string {
	if (!at) return '';
	const seconds = Math.max(0, Math.round((now - at) / 1000));
	if (seconds < 60) return 'just now';
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.round(hours / 24);
	if (days < 7) return `${days}d ago`;
	try {
		return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	} catch {
		return '';
	}
}

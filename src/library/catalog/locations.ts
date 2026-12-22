// Library location ordering and identity policy.
import { IMPORTS_SOURCE_ID, type ContentRecord, type GameRecord, type LocationRecord } from './types';

/**
 * Return a copy of locations sorted with available files before missing ones, then by relative path.
 *
 * @param locations File locations to sort.
 * @returns Sorted copy of the location list.
 */
export function sortLocations(locations: LocationRecord[]): LocationRecord[] {
	return [...locations].sort(
		(left, right) =>
			Number(left.missing) - Number(right.missing) || left.relativePath.localeCompare(right.relativePath)
	);
}

/**
 * Select the highest-priority location for a game, preferring non-missing paths.
 *
 * @param locations Candidate file locations for a content record.
 * @returns First sorted location, or `null` when empty.
 */
export function primaryLocation(locations: LocationRecord[]): LocationRecord | null {
	return sortLocations(locations)[0] ?? null;
}

/**
 * Build the composite IndexedDB key for a location record within a source.
 *
 * @param sourceId Identifier of the owning library source.
 * @param relativePath Relative path of the file within that source.
 * @returns Composite location ID in `<sourceId>::<relativePath>` format.
 */
export function locationIdFor(sourceId: string, relativePath: string): string {
	return `${sourceId}::${relativePath}`;
}

/**
 * Join a content record with sorted locations and playtime into a display game record.
 *
 * @param content Normalized content record.
 * @param rawLocations File locations carrying the content.
 * @param playtimeMs Total accumulated playtime in milliseconds.
 * @returns Hydrated game record with primary location fields.
 */
export function toGameRecord(content: ContentRecord, rawLocations: LocationRecord[], playtimeMs: number): GameRecord {
	const locations = sortLocations(rawLocations);
	const primary = locations.find((location) => !location.missing) ?? locations[0] ?? null;
	return {
		...content,
		playtimeMs,
		locations,
		sourceId: primary?.sourceId ?? IMPORTS_SOURCE_ID,
		relativePath: primary?.relativePath ?? '',
		fileName: primary?.fileName ?? content.title,
		missing: locations.length === 0 || locations.every((location) => location.missing),
		versionCount: 1,
	};
}

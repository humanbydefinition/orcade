// Shared mapping between console systems and display-filter settings keys.
import type { RomSystem } from '../shared/systems';

/** Settings keys storing per-system display filter preset IDs. */
export const FILTER_SETTING_KEYS = [
	'filterGba',
	'filterGb',
	'filterGbc',
	'filterSnes',
	'filterNds',
	'filterNes',
] as const;

/** Settings key storing the display filter preset ID for a system. */
export type FilterSettingKey = (typeof FILTER_SETTING_KEYS)[number];

/** Map from each supported console system to its display filter setting key. */
export const SYSTEM_FILTER_KEYS: Record<RomSystem, FilterSettingKey> = {
	gba: 'filterGba',
	gb: 'filterGb',
	gbc: 'filterGbc',
	snes: 'filterSnes',
	nds: 'filterNds',
	nes: 'filterNes',
};

/**
 * Resolve the persisted display filter setting key for a ROM system.
 *
 * @param system - Target emulated system.
 * @returns Settings key corresponding to the system's display filter preference.
 */
export function filterSettingKeyForSystem(system: RomSystem): FilterSettingKey {
	return SYSTEM_FILTER_KEYS[system];
}

/**
 * Check whether a key is a per-system display filter setting key.
 *
 * @param key - Settings key to inspect.
 * @returns `true` when the key stores a display filter preset ID.
 */
export function isFilterSettingKey(key: string): key is FilterSettingKey {
	return (FILTER_SETTING_KEYS as readonly string[]).includes(key);
}

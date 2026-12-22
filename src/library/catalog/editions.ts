// Release edition grouping, variant labels, and 1G1R ranking helpers.
import type { RomSystem } from '../../shared/systems';
import type { DatEntry, ReleaseStatus, RegionPriority } from '../dat/types';
export type { RegionPriority } from '../dat/types';
import { normalizeTitle } from '../dat/name-tags';

/**
 * Extract the normalized edition suffix from a revision string (for example, `"v2.2.1-EX"` to `"ex"`).
 * Pure numeric revisions like `"Rev 1"` or `"v1.0"` return an empty string.
 *
 * @param revision Revision string to inspect.
 * @returns Normalized edition branch label, or an empty string when none is present.
 */
export function editionSuffix(revision: string | null | undefined): string {
	if (!revision) return '';
	const match = /^(?:rev\s*)?v?\d+(?:\.\d+)*(?:\s*[-–—]\s*|\s+)(.+)$/i.exec(revision.trim());
	return match ? normalizeTitle(match[1]) : '';
}

/**
 * Compute the group key used to cluster variants of the same game while keeping hacks, translations, and editions separate.
 *
 * @param args Release metadata including base title, system, optional DAT match, status, file name, and revision.
 * @returns Stable group key string for variant clustering and 1G1R selection.
 */
export function groupKeyFor(args: {
	baseTitle: string;
	serial: string | null;
	system: RomSystem;
	dat?: DatEntry | null;
	status?: ReleaseStatus;
	fileName?: string;
	revision?: string | null;
}): string {
	const status = args.status ?? args.dat?.status ?? 'retail';
	if (args.dat) {
		const name = status === 'hack' || status === 'translation' ? args.dat.name : args.dat.baseName;
		return `${args.system}:dat:${normalizeTitle(name)}`;
	}
	const title = normalizeTitle(args.baseTitle);
	if (status === 'hack' || status === 'translation') {
		const stem = args.fileName ? normalizeTitle(args.fileName.replace(/\.[a-z0-9]+$/i, '')) : title;
		return `${args.system}:title:${title}:${status}:${stem}`;
	}
	const edition = editionSuffix(args.revision);
	return edition ? `${args.system}:title:${title}:${edition}` : `${args.system}:title:${title}`;
}

/**
 * Format a compact variant badge combining region, non-retail status, and revision.
 *
 * @param args Variant region list, optional revision, and release status.
 * @returns Dot-separated display label, or an empty string if no qualifiers apply.
 */
export function variantLabel(args: { region: string[]; revision: string | null; status: string }): string {
	const parts: string[] = [];
	if (args.region.length > 0 && args.region[0] !== 'Unknown') {
		parts.push(args.region.join(' / '));
	}
	if (args.status && args.status !== 'retail' && args.status !== 'unknown') {
		parts.push(args.status.charAt(0).toUpperCase() + args.status.slice(1));
	}
	if (args.revision) parts.push(args.revision);
	return parts.join(' · ');
}

/**
 * Convert a revision string into a comparable numeric rank (higher means newer).
 *
 * @param revision Revision label such as `"Rev 2"`, `"Rev B"`, or `"v1.1"`.
 * @returns Numeric revision rank, or `0` when absent or unparseable.
 */
export function revisionRank(revision: string | null): number {
	if (!revision) return 0;
	const match = /(\d+(?:\.\d+)?)/.exec(revision);
	if (match) return Number.parseFloat(match[1]);
	const letter = /([a-z])/i.exec(revision.replace(/^rev\s*/i, ''));
	return letter ? letter[1].toUpperCase().charCodeAt(0) - 64 : 0;
}

/** Ranked lowercase region lists for each {@link RegionPriority} preset. */
export const REGION_ORDERS: Record<RegionPriority, string[]> = {
	'us-eu-jp': ['usa', 'europe', 'world', 'australia', 'canada', 'japan'],
	'eu-us-jp': ['europe', 'usa', 'world', 'australia', 'canada', 'japan'],
	'jp-us-eu': ['japan', 'usa', 'europe', 'world', 'australia', 'canada'],
};

/**
 * Return the best (lowest) priority index for a release's regions under the given region order.
 *
 * @param region List of region names associated with a release.
 * @param order Preferred region priority preset.
 * @returns Zero-based priority index, or `priorities.length + 1` when no region matches.
 */
export function regionRank(region: string[], order: RegionPriority): number {
	const priorities = REGION_ORDERS[order];
	let best = priorities.length + 1;
	for (const value of region) {
		const normalized = value.toLowerCase();
		const index = priorities.findIndex((candidate) => normalized === candidate || normalized.includes(candidate));
		if (index >= 0) best = Math.min(best, index);
	}
	return best;
}

/**
 * Map a release status to a sort rank where lower numbers indicate higher preference (`retail` is `0`).
 *
 * @param status Release status label.
 * @returns Numeric preference rank from `0` (retail) through `8` (unknown/other).
 */
export function statusRank(status: string): number {
	switch (status) {
		case 'retail':
			return 0;
		case 'unlicensed':
			return 1;
		case 'demo':
			return 2;
		case 'beta':
			return 3;
		case 'proto':
			return 4;
		case 'debug':
			return 5;
		case 'translation':
			return 6;
		case 'hack':
			return 7;
		default:
			return 8;
	}
}

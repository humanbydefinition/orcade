// DAT catalog import, removal, and metadata projection workflow.
import { projectContentMetadata } from '../catalog/content-metadata';
import { primaryLocation } from '../catalog/locations';
import type { DatEntry, DatIndex } from '../dat/types';
import { buildDatIndex, emptyDatIndex } from '../dat/match-index';
import { checkDatSize, parseDat, systemsInDat } from '../dat/parser';
import { updateDatProjection } from '../../storage/indexed-db/dat';
import { SYSTEMS, SYSTEM_ORDER, type RomSystem } from '../../shared/systems';

/**
 * Apply DAT catalog changes and rebuild the in-memory index from the projected entries.
 *
 * @param changes Per-system DAT updates; null entries remove a system catalog.
 * @param deps Optional projection dependency override for tests.
 * @returns The rebuilt DAT index matching stored projection.
 */
export async function updateDatCatalogs(
	changes: Array<{ system: RomSystem; entries: DatEntry[] | null }>,
	deps: { updateDatProjection?: typeof updateDatProjection } = {}
): Promise<DatIndex> {
	const update = deps.updateDatProjection ?? updateDatProjection;
	let nextIndex = emptyDatIndex();
	await update(changes, (allEntries) => {
		nextIndex = buildDatIndex(allEntries);
		return (content, locations) =>
			projectContentMetadata(content, primaryLocation(locations)?.fileName ?? content.title, nextIndex);
	});
	return nextIndex;
}

/** Result of parsing and projecting one imported DAT file. */
export type DatImportResult = {
	entries: DatEntry[];
	index: DatIndex;
	systems: Array<{ system: RomSystem; count: number }>;
	summary: string;
};

/**
 * Validate, parse, and apply a DAT file using the current projection transaction.
 *
 * @param file Selected DAT text file.
 * @param deps Optional projection dependency override for tests.
 * @returns Import result, or null when the DAT contains no game entries.
 */
export async function importDatCatalog(
	file: File,
	deps: { updateDatProjection?: typeof updateDatProjection } = {}
): Promise<DatImportResult | null> {
	checkDatSize(file);
	const entries = parseDat(await file.text());
	if (entries.length === 0) return null;
	const systems = systemsInDat(entries).map((system) => ({
		system,
		count: entries.filter((entry) => entry.system === system).length,
	}));
	const index = await updateDatCatalogs(
		systems.map(({ system }) => ({
			system,
			entries: entries.filter((entry) => entry.system === system),
		})),
		deps
	);
	return {
		entries,
		index,
		systems,
		summary: systems.map(({ system, count }) => `${SYSTEMS[system].short} ${count}`).join(', '),
	};
}

/**
 * Remove all imported DAT catalogs and return the empty index.
 *
 * @param deps Optional projection dependency override for tests.
 * @returns Empty DAT index.
 */
export async function clearDatCatalog(
	deps: { updateDatProjection?: typeof updateDatProjection } = {}
): Promise<DatIndex> {
	return updateDatCatalogs(
		SYSTEM_ORDER.map((system) => ({ system, entries: null })),
		deps
	);
}
